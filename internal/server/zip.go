package server

import (
	"archive/zip"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// zipSource 待打包条目：磁盘绝对路径 + zip 内顶层名。
type zipSource struct {
	abs   string
	name  string
	isDir bool
}

// handleZip GET /api/zip?path= 或 ?paths=a&paths=b 将目录 / 多选条目流式打包为 zip 下载。
// 单选目录沿用原语义（zip 内顶层为目录名）；多选时各条目平铺在 zip 根，目录递归打包。
func (s *Server) handleZip(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	raw := q["paths"]
	if len(raw) == 0 {
		if p := q.Get("path"); p != "" {
			raw = []string{p}
		}
	}
	if len(raw) == 0 {
		httpError(w, http.StatusBadRequest, "缺少 path")
		return
	}
	if len(raw) > manageMaxItems {
		httpError(w, http.StatusBadRequest, "一次最多打包 200 项")
		return
	}

	sources := make([]zipSource, 0, len(raw))
	used := make(map[string]bool, len(raw))
	for _, p := range raw {
		abs, err := s.safePath(p)
		if err != nil {
			httpError(w, errToStatus(err), err.Error())
			return
		}
		// --hidden 未开启时，隐藏目录（含隐藏祖先）与列表/搜索一致地拒绝打包
		if s.hiddenBlocked(abs) {
			httpError(w, http.StatusNotFound, "路径不存在")
			return
		}
		fi, err := os.Stat(abs)
		if err != nil {
			httpError(w, http.StatusNotFound, "路径不存在")
			return
		}
		if !fi.IsDir() && len(raw) == 1 {
			httpError(w, http.StatusBadRequest, "仅支持打包目录")
			return
		}
		name := uniqueZipTop(used, filepath.Base(abs))
		sources = append(sources, zipSource{abs: abs, name: name, isDir: fi.IsDir()})
	}

	archiveName := "打包下载"
	if len(sources) == 1 {
		archiveName = sources[0].name
	}
	w.Header().Set("Content-Type", "application/zip")
	if cd := mime.FormatMediaType("attachment", map[string]string{"filename": sanitizeFilename(archiveName) + ".zip"}); cd != "" {
		w.Header().Set("Content-Disposition", cd)
	}
	w.Header().Set("X-Accel-Buffering", "no")

	zw := zip.NewWriter(w)
	defer func() { _ = zw.Close() }()

	for _, src := range sources {
		if !src.isDir {
			_ = s.zipAddFile(zw, src.abs, src.name)
			continue
		}
		top := filepath.ToSlash(src.name)
		_ = filepath.WalkDir(src.abs, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if p == src.abs {
				return nil
			}
			// 保留缓存目录（.FileServer）任何情况不打包；其余点开头条目仅 --hidden
			// 时打包，与列表/搜索/直链下载语义一致
			if isCacheEntry(d.Name()) || (!s.cfg.hidden && strings.HasPrefix(d.Name(), ".")) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			rel, rerr := filepath.Rel(src.abs, p)
			if rerr != nil {
				return rerr
			}
			zipName := top + "/" + filepath.ToSlash(rel)

			if d.IsDir() {
				_, cerr := zw.Create(zipName + "/")
				return cerr
			}
			// 跳过符号链接（不跟随，防环与逃逸）
			if d.Type()&fs.ModeSymlink != 0 {
				return nil
			}
			return s.zipWriteEntry(zw, p, zipName, d)
		})
	}
}

// uniqueZipTop 处理同名顶层条目：第二个起追加 " (2)"、" (3)"…
func uniqueZipTop(used map[string]bool, name string) string {
	if !used[name] {
		used[name] = true
		return name
	}
	for i := 2; ; i++ {
		candidate := name + " (" + strconv.Itoa(i) + ")"
		if !used[candidate] {
			used[candidate] = true
			return candidate
		}
	}
}

// zipAddFile 把单个文件写入 zip 指定路径。
func (s *Server) zipAddFile(zw *zip.Writer, abs, name string) error {
	fi, err := os.Stat(abs)
	if err != nil {
		return err
	}
	hdr := &zip.FileHeader{Name: filepath.ToSlash(name), Method: zip.Store}
	hdr.SetMode(fi.Mode())
	hdr.Modified = fi.ModTime()
	fw, err := zw.CreateHeader(hdr)
	if err != nil {
		return err
	}
	f, err := os.Open(abs)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	_, err = io.Copy(fw, f)
	return err
}

// zipWriteEntry 把 WalkDir 到的普通文件写入 zip（Store 模式，避免无谓压缩）。
func (s *Server) zipWriteEntry(zw *zip.Writer, abs, name string, d fs.DirEntry) error {
	info, ierr := d.Info()
	if ierr != nil {
		return ierr
	}
	hdr := &zip.FileHeader{Name: name, Method: zip.Store}
	hdr.SetMode(info.Mode())
	hdr.Modified = info.ModTime()
	fw, cerr := zw.CreateHeader(hdr)
	if cerr != nil {
		return cerr
	}
	// 在闭包内打开/关闭，避免大目录下句柄泄漏
	f, oerr := os.Open(abs)
	if oerr != nil {
		return oerr
	}
	defer func() { _ = f.Close() }()
	_, cerr = io.Copy(fw, f)
	return cerr
}

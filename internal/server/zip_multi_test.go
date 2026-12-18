package server

import (
	"archive/zip"
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

func TestZipMultiPaths(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel, content string) {
		t.Helper()
		p := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	mustWrite("a.jpg", "AAA")
	mustWrite("b.png", "BBB")
	mustWrite("dir/nested/c.txt", "CCC")

	srv := New(root, Options{})
	q := url.Values{}
	q.Add("paths", "a.jpg")
	q.Add("paths", "b.png")
	q.Add("paths", "dir")
	req := httptest.NewRequest(http.MethodGet, "/api/zip?"+q.Encode(), nil)
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}

	zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatalf("zip 解析失败: %v", err)
	}
	got := make([]string, 0, len(zr.File))
	contents := map[string]string{}
	for _, f := range zr.File {
		got = append(got, f.Name)
		if f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		var buf bytes.Buffer
		_, _ = buf.ReadFrom(rc)
		_ = rc.Close()
		contents[f.Name] = buf.String()
	}
	sort.Strings(got)
	want := []string{"a.jpg", "b.png", "dir/nested/", "dir/nested/c.txt"}
	if len(got) != len(want) {
		t.Fatalf("条目 = %v，期望 %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("条目 = %v，期望 %v", got, want)
		}
	}
	if contents["a.jpg"] != "AAA" || contents["b.png"] != "BBB" || contents["dir/nested/c.txt"] != "CCC" {
		t.Fatalf("内容不符: %v", contents)
	}
}

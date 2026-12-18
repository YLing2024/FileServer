package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

// ssoReq 模拟 SSO 网关转发到本机的请求：可控制 X-Auth-User 与来源地址。
func ssoReq(t *testing.T, srv *Server, method, target, user, remoteAddr string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var rdr *bytes.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("序列化请求失败: %v", err)
		}
		rdr = bytes.NewReader(data)
	} else {
		rdr = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, target, rdr)
	req.RemoteAddr = remoteAddr
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if user != "" {
		req.Header.Set("X-Auth-User", user)
	}
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	return rec
}

func TestTrustAuthUserManage(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "a.txt")
	if err := os.WriteFile(path, []byte("hi"), 0o644); err != nil {
		t.Fatalf("写入测试文件失败: %v", err)
	}
	srv := New(root, Options{AuthMode: "none", TrustAuthUser: true})

	// 带网关身份：/api/info manage=true，可删除。
	rec := ssoReq(t, srv, http.MethodGet, "/api/info", "admin", "127.0.0.1:41000", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("info 状态码 = %d", rec.Code)
	}
	var info map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("解析 info 失败: %v", err)
	}
	if info["manage"] != true {
		t.Fatalf("带 X-Auth-User 时 manage 应为 true，实际 %v", info["manage"])
	}
	rec = ssoReq(t, srv, http.MethodPost, "/api/delete", "admin", "127.0.0.1:41000",
		map[string]any{"paths": []string{"a.txt"}})
	if rec.Code != http.StatusOK {
		t.Fatalf("删除状态码 = %d body=%s", rec.Code, rec.Body.String())
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("文件应已删除，stat err=%v", err)
	}

	// 无身份：manage=false 且写操作 401。
	rec = ssoReq(t, srv, http.MethodGet, "/api/info", "", "127.0.0.1:41000", nil)
	info = nil
	_ = json.Unmarshal(rec.Body.Bytes(), &info)
	if info["manage"] != false {
		t.Fatalf("无 X-Auth-User 时 manage 应为 false")
	}
	rec = ssoReq(t, srv, http.MethodPost, "/api/delete", "", "127.0.0.1:41000",
		map[string]any{"paths": []string{"a.txt"}})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("无身份删除应 401，实际 %d", rec.Code)
	}

	// 非回环来源携带 X-Auth-User 不得被信任。
	rec = ssoReq(t, srv, http.MethodPost, "/api/delete", "admin", "203.0.113.9:41000",
		map[string]any{"paths": []string{"a.txt"}})
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("非回环来源应 401，实际 %d", rec.Code)
	}

	// 未开启 --trust-auth-user 时不信任该头。
	plain := New(t.TempDir(), Options{AuthMode: "none"})
	rec = ssoReq(t, plain, http.MethodGet, "/api/info", "admin", "127.0.0.1:41000", nil)
	info = nil
	_ = json.Unmarshal(rec.Body.Bytes(), &info)
	if info["manage"] != false {
		t.Fatalf("未开启信任时 manage 应为 false")
	}
}

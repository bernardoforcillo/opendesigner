package server

import (
	"compress/gzip"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

// getBody issues a GET against mux and returns the status and body, so each
// test below reads as one request and one assertion.
func getBody(t *testing.T, mux *http.ServeMux, path string) (int, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec.Code, rec.Body.String()
}

// A binary built with the frontend embedded serves it with no flags at all:
// this is the whole point of `npx @opendesigner/cli` needing no build step.
func TestMountWebServesEmbeddedIndex(t *testing.T) {
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<title>embedded</title>")},
	})

	code, body := getBody(t, mux, "/")
	if code != http.StatusOK {
		t.Fatalf("GET / = %d, want 200", code)
	}
	if !strings.Contains(body, "embedded") {
		t.Errorf("GET / body = %q, want the embedded index.html", body)
	}
}

// -web keeps working for `pnpm --dir web dev` workflows, and must win over the
// embedded copy -- otherwise a developer's rebuilt frontend would be masked by
// whatever was baked into the binary.
func TestMountWebDirOverridesEmbedded(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<title>from disk</title>"), 0o644); err != nil {
		t.Fatal(err)
	}

	mux := http.NewServeMux()
	MountWeb(mux, dir, fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<title>embedded</title>")},
	})

	code, body := getBody(t, mux, "/")
	if code != http.StatusOK {
		t.Fatalf("GET / = %d, want 200", code)
	}
	if !strings.Contains(body, "from disk") {
		t.Errorf("GET / body = %q, want the on-disk index.html to win", body)
	}
}

// web/dist is gitignored, so a clean checkout embeds only the placeholder and
// the binary compiles with no frontend in it. That must say so, because the
// bare 404 a FileServer would return sends you looking for a routing bug
// instead of a missing `pnpm --dir web build`.
func TestMountWebMissingIndexExplainsHowToBuild(t *testing.T) {
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{})

	code, body := getBody(t, mux, "/")
	if code != http.StatusInternalServerError {
		t.Fatalf("GET / = %d, want 500", code)
	}
	if !strings.Contains(body, "pnpm --dir web build") {
		t.Errorf("GET / body = %q, want it to name the build command", body)
	}
	if !strings.Contains(body, "-web") {
		t.Errorf("GET / body = %q, want it to mention the -web escape hatch", body)
	}
}

// The editor loads its Vite bundles from /assets/, a sibling of index.html, so
// serving the root alone is not enough.
func TestMountWebServesEmbeddedSubdirectory(t *testing.T) {
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{
		"index.html":     &fstest.MapFile{Data: []byte("<title>embedded</title>")},
		"assets/main.js": &fstest.MapFile{Data: []byte("console.log(1)")},
	})

	code, body := getBody(t, mux, "/assets/main.js")
	if code != http.StatusOK {
		t.Fatalf("GET /assets/main.js = %d, want 200", code)
	}
	if !strings.Contains(body, "console.log(1)") {
		t.Errorf("GET /assets/main.js body = %q, want the embedded bundle", body)
	}
}

// MountWeb must not shadow the API routes mounted beside it. ServeMux gives
// longer patterns precedence, so this is really a guard against someone later
// "simplifying" MountWeb into a catch-all that swallows /assets-api/.
func TestMountWebLeavesAssetRouteAlone(t *testing.T) {
	mux := http.NewServeMux()
	mux.Handle(AssetPrefix, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("asset api"))
	}))
	MountWeb(mux, "", fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<title>embedded</title>")},
	})

	code, body := getBody(t, mux, AssetPrefix+"doc1/abc")
	if code != http.StatusOK || body != "asset api" {
		t.Errorf("GET %sdoc1/abc = %d %q, want 200 %q", AssetPrefix, code, body, "asset api")
	}
}

// compile-time guard: MountWeb takes an fs.FS, so web.Dist and fstest.MapFS are
// interchangeable and the handler stays testable without touching the embed.
var _ func(*http.ServeMux, string, fs.FS) = MountWeb

// The editor lives at /doc/<id> (client-side routing): a shared link or a reload
// there must get the app, not a 404. Real files still win, and a missing asset
// stays a 404 instead of becoming HTML that a script tag would choke on.
func TestMountWebFallsBackToIndexForClientRoutes(t *testing.T) {
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<title>embedded</title>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log(1)")},
	})

	for _, p := range []string{"/doc/0f8b1c3e-5a52-4c7d-9a1e-2b3c4d5e6f70", "/doc/anything", "/unknown"} {
		code, body := getBody(t, mux, p)
		if code != http.StatusOK || !strings.Contains(body, "embedded") {
			t.Errorf("GET %s = %d %q, want 200 with index.html", p, code, body)
		}
	}
	if code, body := getBody(t, mux, "/assets/app.js"); code != http.StatusOK || !strings.Contains(body, "console.log") {
		t.Errorf("GET /assets/app.js = %d %q, want the real file", code, body)
	}
	if code, _ := getBody(t, mux, "/assets/missing.js"); code != http.StatusNotFound {
		t.Errorf("GET /assets/missing.js = %d, want 404", code)
	}
}

// A hashed asset never changes under its name, so it is cached for good;
// index.html (also when it answers a client-side route) is revalidated, so a
// new build is picked up on the next visit.
func TestWebCacheHeaders(t *testing.T) {
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{
		"index.html":        &fstest.MapFile{Data: []byte("<title>app</title>")},
		"assets/app-abc.js": &fstest.MapFile{Data: []byte("console.log(1)")},
	})
	for path, want := range map[string]string{
		"/assets/app-abc.js": "public, max-age=31536000, immutable",
		"/":                  "no-cache",
		"/doc/0123":          "no-cache",
	} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if got := rec.Header().Get("Cache-Control"); got != want {
			t.Errorf("GET %s Cache-Control = %q, want %q", path, got, want)
		}
	}
}

// Scripts and the wasm are sent gzipped to a client that accepts it, with the
// right type; a client that does not, a byte range, and a tiny file get the
// plain bytes.
func TestWebGzip(t *testing.T) {
	script := strings.Repeat("const answer = 42;\n", 400)
	mux := http.NewServeMux()
	MountWeb(mux, "", fstest.MapFS{
		"index.html":           &fstest.MapFile{Data: []byte("<title>app</title>")},
		"assets/app-abc.js":    &fstest.MapFile{Data: []byte(script)},
		"assets/kit-abc.wasm":  &fstest.MapFile{Data: []byte(strings.Repeat("\x00asm", 800))},
		"assets/small-abc.css": &fstest.MapFile{Data: []byte("a{}")},
	})
	get := func(path string, header ...string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		for i := 0; i+1 < len(header); i += 2 {
			req.Header.Set(header[i], header[i+1])
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	for i := 0; i < 2; i++ { // the second pass is served from the cache
		rec := get("/assets/app-abc.js", "Accept-Encoding", "br, gzip")
		if rec.Header().Get("Content-Encoding") != "gzip" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/javascript") {
			t.Fatalf("script headers = %v, want gzip and text/javascript", rec.Header())
		}
		if rec.Header().Get("Vary") != "Accept-Encoding" {
			t.Errorf("Vary = %q, want Accept-Encoding", rec.Header().Get("Vary"))
		}
		zr, err := gzip.NewReader(rec.Body)
		if err != nil {
			t.Fatal(err)
		}
		plain, _ := io.ReadAll(zr)
		if string(plain) != script {
			t.Errorf("gunzipped script differs from the file (%d bytes, want %d)", len(plain), len(script))
		}
	}
	if rec := get("/assets/kit-abc.wasm", "Accept-Encoding", "gzip"); rec.Header().Get("Content-Type") != "application/wasm" || rec.Header().Get("Content-Encoding") != "gzip" {
		t.Errorf("wasm headers = %v, want gzip and application/wasm", rec.Header())
	}
	for name, rec := range map[string]*httptest.ResponseRecorder{
		"no Accept-Encoding": get("/assets/app-abc.js"),
		"gzip refused":       get("/assets/app-abc.js", "Accept-Encoding", "gzip;q=0"),
		"byte range":         get("/assets/app-abc.js", "Accept-Encoding", "gzip", "Range", "bytes=0-9"),
		"tiny file":          get("/assets/small-abc.css", "Accept-Encoding", "gzip"),
	} {
		if enc := rec.Header().Get("Content-Encoding"); enc != "" {
			t.Errorf("%s: Content-Encoding = %q, want none", name, enc)
		}
	}
	if rec := get("/assets/missing-abc.js", "Accept-Encoding", "gzip"); rec.Code != http.StatusNotFound {
		t.Errorf("missing asset = %d, want 404", rec.Code)
	}
}

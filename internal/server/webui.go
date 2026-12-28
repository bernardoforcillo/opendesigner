package server

import (
	"bytes"
	"compress/gzip"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"sync"
	"time"
)

// noWebUIMessage is what a binary built without a frontend answers on "/". It
// names both ways out because the two audiences are different: whoever built
// from a clean checkout wants the pnpm line, and whoever is mid `pnpm --dir web
// dev` wants -web. A bare 404 from a FileServer would send either one looking
// for a routing bug.
const noWebUIMessage = `opendesigner was built without the web UI.

web/dist was empty at build time. Build the frontend and rebuild the binary:

    pnpm --dir web build

or point the running server at a frontend directory:

    opendesigner serve -web web/dist
`

// spaHandler serves files from fsys and falls back to index.html for the
// client-side routes (`/doc/<id>`, see web/src/home/router.tsx), so a shared
// link or a reload on one of them opens the app instead of a 404.
//
// The fallback is for page navigations only: a path whose last segment has an
// extension (a missing /assets/app.js, /favicon.ico) is a real 404, never HTML
// that a script tag would choke on.
//
// Two things make the app cheap to load. Files under assets/ carry a content
// hash in their name (Vite), so they are cached for good; everything else,
// index.html first, is revalidated on every visit so a new build is picked up.
// And text-like files (scripts, styles, the CanvasKit wasm) are sent gzipped
// to a client that accepts it: the entry script is a third of its size.
func spaHandler(fsys fs.FS) http.Handler {
	files := http.FileServerFS(fsys)
	gz := &gzipCache{fsys: fsys}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
			if name != "" && path.Ext(name) == "" {
				if _, err := fs.Stat(fsys, name); err != nil {
					r = r.Clone(r.Context())
					r.URL.Path = "/"
					name = ""
				}
			}
			if name == "" {
				name = "index.html"
			}
			if strings.HasPrefix(name, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			if gz.serve(w, r, name) {
				return
			}
		}
		files.ServeHTTP(w, r)
	})
}

// compressible lists the extensions worth gzipping, with the type to announce
// (a gzipped body cannot be sniffed, and wasm must be application/wasm for
// streaming compilation).
var compressible = map[string]string{
	".html": "text/html; charset=utf-8",
	".js":   "text/javascript; charset=utf-8",
	".mjs":  "text/javascript; charset=utf-8",
	".css":  "text/css; charset=utf-8",
	".json": "application/json",
	".svg":  "image/svg+xml",
	".map":  "application/json",
	".wasm": "application/wasm",
}

// gzipCache compresses each file once and keeps the result. An entry is
// reused only while the file's size and modification time are unchanged, so
// a frontend rebuilt under `-web` is never served stale.
type gzipCache struct {
	fsys fs.FS
	mu   sync.Mutex
	m    map[string]gzipEntry
}

type gzipEntry struct {
	size int64
	mod  time.Time
	data []byte
}

// serve writes the gzipped file and reports true, or reports false when the
// request should take the plain path: the client does not accept gzip, asks
// for a byte range, or the file is missing, not text-like, or too small to gain.
func (c *gzipCache) serve(w http.ResponseWriter, r *http.Request, name string) bool {
	ctype, ok := compressible[path.Ext(name)]
	if !ok || r.Header.Get("Range") != "" || !acceptsGzip(r) {
		return false
	}
	info, err := fs.Stat(c.fsys, name)
	if err != nil || info.IsDir() || info.Size() < 1024 {
		return false
	}
	c.mu.Lock()
	e, hit := c.m[name]
	c.mu.Unlock()
	if !hit || e.size != info.Size() || !e.mod.Equal(info.ModTime()) {
		raw, err := fs.ReadFile(c.fsys, name)
		if err != nil {
			return false
		}
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		if _, err := zw.Write(raw); err != nil || zw.Close() != nil {
			return false
		}
		e = gzipEntry{size: info.Size(), mod: info.ModTime(), data: buf.Bytes()}
		c.mu.Lock()
		if c.m == nil {
			c.m = map[string]gzipEntry{}
		}
		c.m[name] = e
		c.mu.Unlock()
	}
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("Content-Encoding", "gzip")
	h.Add("Vary", "Accept-Encoding")
	http.ServeContent(w, r, "", e.mod, bytes.NewReader(e.data))
	return true
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		enc, q, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.EqualFold(strings.TrimSpace(enc), "gzip") && strings.TrimSpace(q) != "q=0" {
			return true
		}
	}
	return false
}

// MountWeb serves the editor at "/".
//
// dir wins when non-empty: -web is the development escape hatch, and a
// developer's freshly built frontend must never be masked by whatever copy was
// baked into the binary. With dir empty the embedded copy is served, which is
// what makes `npx @opendesigner/cli` work with no build step and no flags.
//
// embedded is an fs.FS rather than the embed.FS itself so that the caller owns
// the "dist" prefix (see web/embed.go) and tests can pass an fstest.MapFS.
//
// The pattern is "/" and therefore the mux's weakest: every API route mounted
// beside it is longer and keeps precedence.
func MountWeb(mux *http.ServeMux, dir string, embedded fs.FS) {
	if dir != "" {
		mux.Handle("/", spaHandler(os.DirFS(dir)))
		return
	}
	// web/dist is gitignored, so a clean checkout embeds only the placeholder
	// and still compiles. Detecting that here, once at mount time, turns a
	// puzzling 404 into an answer.
	if _, err := fs.Stat(embedded, "index.html"); err != nil {
		mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, noWebUIMessage, http.StatusInternalServerError)
		}))
		return
	}
	mux.Handle("/", spaHandler(embedded))
}

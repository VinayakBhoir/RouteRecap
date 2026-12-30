"""Local server: serves the app and saves renders into output/. Nothing leaves this computer."""
import http.server, os, re, webbrowser
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class Handler(http.server.SimpleHTTPRequestHandler):
    def do_POST(self):
        name = re.sub(r"[^\w.-]", "_", self.path.rsplit("/", 1)[-1])
        if not self.path.startswith("/save/") or not name.endswith((".mp4", ".json")) \
                or self.headers.get("Origin") != "http://localhost:8000":
            return self.send_error(403)
        left = int(self.headers["Content-Length"])
        with open(os.path.join("output", name), "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk: break
                f.write(chunk); left -= len(chunk)
        self.send_response(204); self.end_headers()

server = http.server.ThreadingHTTPServer(("127.0.0.1", 8000), Handler)
print("Open http://localhost:8000  (Ctrl+C to stop)")
webbrowser.open("http://localhost:8000")
server.serve_forever()

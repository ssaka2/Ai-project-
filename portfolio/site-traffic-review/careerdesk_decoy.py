"""Run a read-only CareerDesk decoy and a separate local observer."""
import json
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock, Thread

ROOT = Path(__file__).resolve().parent
CSS = ROOT.parents[1] / "src/AiCareerDesk.Web/wwwroot/css/site.css"
NAV = '<header><nav aria-label="Main navigation"><a class="brand" href="/">AI Career Desk</a><a href="/Jobs">My jobs</a><a href="/Jobs/FollowUps">Follow-ups</a><a href="/Resumes">My resumes</a></nav></header>'
PAGES = {
    "/": '<section class="hero"><p class="eyebrow">YOUR NEXT ROLE STARTS HERE</p><h1>A clearer view of your job search.</h1><p>Save opportunities, keep application notes, and track your next step in one place.</p><a class="button" href="/Jobs">Open my job dashboard</a></section>',
    "/Jobs": '<h1>My job dashboard</h1><section class="cards"><article><h2>Full-stack .NET Developer</h2><p>Sample Works · Saved</p><a href="/Jobs/Details/1">View job</a></article></section>',
    "/Jobs/Details/1": '<h1>Full-stack .NET Developer</h1><p>Sample Works · Saved</p><p>Build browser interfaces and services with ASP.NET Core and SQL Server.</p><a href="/Jobs">Back to my jobs</a>',
    "/Jobs/FollowUps": '<h1>Follow-ups</h1><p>No follow-ups scheduled.</p>',
    "/Resumes": '<h1>My resumes</h1><p>Full-stack developer · Sample resume</p>',
}


class Timeline:
    def __init__(self):
        self.rows = deque(maxlen=1000)
        self.lock = Lock()
        self.sequence = 0

    def record(self, method, path, status):
        with self.lock:
            self.sequence += 1
            self.rows.append(dict(sequence=self.sequence, time=datetime.now(timezone.utc).isoformat(),
                                  method=method[:24], path=path[:256], truncated=len(path) > 256, status=status))

    def snapshot(self):
        with self.lock:
            return {"events": list(self.rows), "total": self.sequence}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def reply(self, status, mime, data):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def dispatch(self):
        if self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
            return self.reply(403, "text/plain", b"Invalid host")
        path = self.path.partition("?")[0].partition("#")[0]
        if self.server.observer:
            return self.observe(path)
        method = self.command
        mime = "text/plain; charset=utf-8"
        if method not in ("GET", "HEAD"):
            status, data = 405, b"Read-only resource"
        elif path == "/css/site.css":
            status, mime, data = 200, "text/css", self.server.site_css
        elif path in PAGES:
            status, mime = 200, "text/html; charset=utf-8"
            data = ('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AI Career Desk</title><link rel="stylesheet" href="/css/site.css">' + NAV + '<main>' + PAGES[path] + '</main><footer>AI Career Desk · Development preview</footer></html>').encode()
        else:
            status, data = 404, b"Page not found"
        self.server.timeline.record(method, path, status)
        self.reply(status, mime, data)

    def observe(self, path):
        if self.command not in ("GET", "HEAD"):
            return self.reply(405, "text/plain", b"Read-only resource")
        if path == "/events":
            return self.reply(200, "application/json", json.dumps(self.server.timeline.snapshot()).encode())
        assets = {"/": ("observer.html", "text/html; charset=utf-8"), "/observer.js": ("observer.js", "text/javascript"),
                  "/review.js": ("review.js", "text/javascript"), "/style.css": ("style.css", "text/css")}
        if path not in assets:
            return self.reply(404, "text/plain", b"Page not found")
        filename, mime = assets[path]
        self.reply(200, mime, (ROOT / filename).read_bytes())

    def __getattr__(self, name):
        if name.startswith("do_"):
            return self.dispatch
        raise AttributeError(name)


def listener(port, timeline, observer=False):
    style = CSS.read_bytes() if not observer else b""
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.observer, server.timeline, server.site_css = observer, timeline, style
    return server


if __name__ == "__main__":
    timeline = Timeline()
    with listener(8088, timeline) as decoy, listener(8089, timeline, True) as observer:
        worker = Thread(target=decoy.serve_forever)
        worker.start()
        try:
            print("CareerDesk: http://127.0.0.1:8088\nObserver: http://127.0.0.1:8089", flush=True)
            observer.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            decoy.shutdown()
            worker.join()

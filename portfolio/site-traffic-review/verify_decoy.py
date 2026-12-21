"""Exercise the decoy boundary and the browser's route comparison."""
from contextlib import ExitStack
from http.client import HTTPConnection
from threading import Thread
import json

from careerdesk_decoy import Timeline, listener


def request(server, method, path, body=None, headers=None):
    connection = HTTPConnection("127.0.0.1", server.server_port, timeout=5)
    try:
        connection.request(method, path, body, headers or {})
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


def verify(browser=False):
    with ExitStack() as stack:
        timeline = Timeline()
        decoy, observer = (stack.enter_context(listener(0, timeline, flag)) for flag in (False, True))
        for server in (decoy, observer):
            thread = Thread(target=server.serve_forever)
            thread.start()
            stack.callback(thread.join)
            stack.callback(server.shutdown)
        assert request(decoy, "GET", "/Jobs?private=query")[0] == 200
        assert request(decoy, "POST", "/Jobs", "private-body")[0] == 405
        assert request(decoy, "GET", "/events")[0] == 404
        assert request(observer, "GET", "/events", headers={"Host": "example.org"})[0] == 403
        status, payload = request(observer, "GET", "/events")
        assert status == 200 and b"private" not in payload
        assert [e["sequence"] for e in json.loads(payload)["events"]] == [1, 2, 3]
        if browser:
            from playwright.sync_api import sync_playwright, expect
            with sync_playwright() as pw:
                chromium = pw.chromium.launch()
                page = chromium.new_page()
                page.goto(f"http://127.0.0.1:{decoy.server_port}")
                page.get_by_role("link", name="Open my job dashboard").click()
                expect(page.get_by_role("heading", name="My job dashboard")).to_be_visible()
                page.goto(f"http://127.0.0.1:{observer.server_port}")
                expect(page.locator("#timeline")).to_contain_text("/Jobs")
                page.locator("#site").fill("https://example.org")
                page.locator("#original").set_input_files({
                    "name": "sample.jsonl", "mimeType": "text/plain",
                    "buffer": b'{"host":"example.org","path":"/Jobs","status":403}'
                })
                page.get_by_role("button", name="Compare routes").click()
                expect(page.locator("#summary")).to_contain_text("1 shared routes")
                assert page.locator("#matches td").all_text_contents() == ["/Jobs", "3", "1", "1"]
                chromium.close()


if __name__ == "__main__":
    import sys
    verify("--browser" in sys.argv)

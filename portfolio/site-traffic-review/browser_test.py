"""Verify the sample, uploaded JSON Lines and invalidation of stale results."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

handler = partial(SimpleHTTPRequestHandler, directory=str(Path(__file__).parent))
with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
    worker = Thread(target=server.serve_forever)
    worker.start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 390, "height": 840})
            page.goto(f"http://127.0.0.1:{server.server_port}")
            page.get_by_role("button", name="Try sample traffic").click()
            expect(page.get_by_role("status")).to_contain_text("7 matching requests")
            assert page.locator("tbody tr").first.locator("td").all_text_contents() == [
                "/account", "4", "3", "0", "0"
            ]
            page.locator("#site").fill("https://sample.test")
            expect(page.locator("#results")).to_be_hidden()
            page.locator("#logs").set_input_files({
                "name": "log.jsonl", "mimeType": "text/plain",
                "buffer": b'{"host":"sample.test","path":"/home?q=test","status":200}'
            })
            page.get_by_role("button", name="Review log").click()
            expect(page.locator("tbody tr td").first).to_have_text("/home")
            expect(page.get_by_role("status")).to_contain_text("1 matching requests")
            browser.close()
    finally:
        server.shutdown()
        worker.join()

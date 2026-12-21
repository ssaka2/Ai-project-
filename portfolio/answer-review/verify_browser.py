"""Check submitting a verdict on mobile and reopening the queue on desktop."""
import os
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def main():
    with tempfile.TemporaryDirectory() as directory:
        server = subprocess.Popen(
            ["node", "server.ts"], cwd=Path(__file__).parent,
            env={**os.environ, "REVIEW_DB": str(Path(directory) / "test.sqlite")},
            stdout=subprocess.PIPE, text=True,
        )
        try:
            assert "4173" in server.stdout.readline()
            with sync_playwright() as playwright:
                browser = playwright.chromium.launch()
                for width in (390, 1440):
                    page = browser.new_page(viewport={"width": width, "height": 900})
                    page.goto("http://127.0.0.1:4173")
                    card = page.locator("article").filter(has_text="Export format")
                    if width == 390:
                        card.get_by_role("button", name="Unsupported", exact=True).click()
                    expect(card.get_by_text("Reviewed · unsupported")).to_be_visible()
                    expect(page.get_by_text("2 of 3 awaiting review")).to_be_visible()
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                    page.close()
                browser.close()
        finally:
            server.terminate()
            server.wait()


if __name__ == "__main__":
    main()

"""Capture README screenshots. UNTESTED in the authoring environment (it has no browser).

Setup (once):   pip install playwright   then   python -m playwright install chromium
Run with the API (:8000) and frontend (:5173) both running:   python scripts/screenshots.py
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent.parent / "docs" / "screenshots"
BASE = "http://127.0.0.1:5173"

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.goto(f"{BASE}/start"); page.wait_for_selector(".pick-grid")
    for button in page.query_selector_all(".pick-poster")[:6]:      # like six popular movies
        button.click()
    page.wait_for_timeout(1200); page.screenshot(path=OUT / "1-onboarding.png")
    page.goto(BASE); page.wait_for_selector(".shelf"); page.wait_for_timeout(1500)
    page.screenshot(path=OUT / "2-discover.png")
    page.get_by_role("button", name="Why this?").first.click(); page.wait_for_timeout(500)
    page.screenshot(path=OUT / "3-why-this.png"); page.keyboard.press("Escape")
    page.goto(f"{BASE}/lab"); page.wait_for_selector(".stubs"); page.wait_for_timeout(500)
    page.screenshot(path=OUT / "4-model-lab.png", full_page=True)
    mobile = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    mobile.goto(BASE); mobile.wait_for_selector(".shelf, .pick-grid"); mobile.wait_for_timeout(1500)
    mobile.screenshot(path=OUT / "5-mobile.png")
    browser.close()
print("Saved to", OUT)

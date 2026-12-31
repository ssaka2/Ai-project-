"""Offline browser regression with a synthetic IndexedDB workspace."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from shutil import which
from threading import Thread
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).parent / "web/public"
with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(root))) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=which("chromium"))
    page = browser.new_page()
    page.set_default_timeout(3000)
    origin = f"http://127.0.0.1:{server.server_port}"
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    page.evaluate("""async () => {
      const {act}=await import('./desk.mjs')
      const s={items:[],jobs:[],candidates:[],boards:[],revision:0}
      await act(s,'candidate',{name:'Synthetic Tester',email:'test@example.org',target_role:'Engineer',
        experience:'SQL reports',skills:['SQL'],locations:['US'],authorization:'opt_pending',
        future_sponsorship:true,consent:true,availability:'After graduation and approval in May 2027'})
      await act(s,'job',{company:'Sample',title:'Engineer',location:'Chicago, IL',
        description:'SQL developer',url:'https://example.org/job'})
      await act(s,'listing',{id:s.jobs[0].id,status:'open',description:'SQL developer',evidence:'Synthetic copy'})
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open('staffing-pilot')
        req.onsuccess=()=>{
          const tx=req.result.transaction('desk','readwrite')
          tx.oncomplete=()=>resolve()
          tx.onabort=reject
          tx.objectStore('desk').put(s,'records')
        }
      })
    }""")
    page.reload()
    case = page.locator(".case")
    case.click()
    approve = page.locator('#advance option[value="approved"]')

    def answer(term, evidence, status="confirmed", resolve=False):
        box = page.locator("details").filter(has=page.locator("summary", has_text=term))
        box.locator("summary").click()
        box.locator("select").select_option(status)
        box.locator("[name=source]").fill("Synthetic email")
        box.locator("textarea").fill(evidence)
        if resolve:
            box.locator("[name=resolve]").check()
        box.get_by_text("Save answer").click()
        expect(page.locator("dialog")).not_to_be_visible()
        case.click()

    answer("start condition", "May start accepted")
    page.reload()
    case.click()
    expect(approve).to_have_count(0)
    expect(page.get_by_text("Eligibility review · 2 unresolved")).to_be_visible()
    answer("pending OPT", "Pending status accepted")
    expect(approve).to_have_count(0)
    answer("H-1B", "New petitions accepted")
    expect(approve).to_have_count(1)
    page.locator("#advance button").click()
    expect(page.locator(".case .badge")).to_have_text("approved")
    case.click()
    answer("H-1B", "No new petitions", "denied")
    expect(approve).to_have_count(0)
    answer("H-1B", "Updated HR policy allows petitions", resolve=True)
    expect(approve).to_have_count(1)
    print("Chromium", browser.version, "passed partial, persisted, approved, conflict and resolution checks")
    browser.close()
    server.shutdown()

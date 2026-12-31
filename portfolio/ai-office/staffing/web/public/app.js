import {drafts} from './outreach.mjs'
import {review} from './eligibility.mjs'
import {act} from './desk.mjs'
const db=new Promise((resolve,reject)=>{
 const req=indexedDB.open("staffing-pilot",1);
 req.onupgradeneeded=()=>req.result.createObjectStore("desk");
 req.onerror=()=>reject(Error("Enable browser storage to use the desk."));
 req.onsuccess=()=>resolve(req.result)
})
let cloudKey = sessionStorage.getItem('office:cloud')||'';
async function rpc(action,data={},revision,accessKey=cloudKey){
 const r=await fetch("https://szalpqiidotcpkvzawuz.supabase.co/functions/v1/staffing",{
   method:'POST',headers:{'Content-Type':'application/json','x-desk-key':accessKey},
   body:JSON.stringify({action,data,revision})
 });
 if(action==="state" && (r.status===401 || r.status===403)){
   throw new Error("The operator key was rejected. Copy the current staffing_operator value from Vault and try again.");
 }
 const result=await r.json();
 if(!r.ok)throw Error(result.error||"Cloud unavailable");
 return result;
}
async function records(){
 if(cloudKey)return rpc("state");
 const conn=await db;
 return new Promise((resolve,reject)=>{
  const req=conn.transaction('desk').objectStore('desk').get('records')
  req.onsuccess=()=>resolve(req.result||{items:[],jobs:[],candidates:[],boards:[],revision:0})
  req.onerror=()=>reject(Error('Unable to read workspace'))
 })
}
async function persist(action,data,revision){
 if(cloudKey)return rpc(action,data,revision);
 const s=await records();
 if(s.revision!==revision)throw Error('Reload to review recent changes.')
 const message=await act(s,action,data)
 const conn=await db
 return new Promise((resolve,reject)=>{
  const tx=conn.transaction('desk','readwrite'),table=tx.objectStore('desk'),req=table.get('records')
  req.onsuccess=()=>{if((req.result?.revision||0)!==revision)tx.abort();else table.put(s,'records')}
  tx.oncomplete=()=>resolve({message})
  tx.onabort=()=>reject(Error('Save failed. Check browser storage and refresh.'))
 })
}
"use strict";
const $ = selector => document.querySelector(selector);
const modal = $("#modal"), detail = $("#detail"), list = $("#list");
const search = $("#search"), stage = $("#stage");
let state, view = "queue", timer, busy = false;
const stages = {
  matched:["prepared"], prepared:["approved"], approved:["applied","prepared"],
  applied:["interview","offer","applied","rejected"], interview:["offer","interview","rejected"],
  offer:["accepted","rejected"], accepted:["placed","rejected"], placed:[], withdrawn:[], rejected:[]
};
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function group(cls, ...children) {
  const node = el("div",null,cls);
  node.append(...children);
  return node;
}
function button(label, action, cls) {
  const node = el("button",label,cls);
  node.type = "button";
  node.onclick = action;
  return node;
}
function pair(title, subtitle) {
  const node = el("span",title);
  node.append(el("small",subtitle));
  return node;
}
function notify(text) {
  if (modal.open) {
    $("#error").textContent = text;
    return;
  }
  clearTimeout(timer);
  $("#notice").textContent = text;
  $("#notice").hidden = false;
  timer = setTimeout(() => $("#notice").hidden = true, 5500);
}
async function load() {
  state = await records();
  render();
}
async function post(action, data = {}) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button:not(#close)").forEach(b => b.disabled = true);
  $("#error").textContent = "";
  try {
    const result = await persist(action,data,state.revision);
    modal.close();
    await load();
    notify(result.message || "Saved");
  } catch(err) {notify(err.message);}
  finally {
    busy = false;
    document.querySelectorAll("button").forEach(b => b.disabled = false);
  }
}
function show(title,...nodes) {
  $("#heading").textContent = title;
  $("#error").textContent = "";
  detail.replaceChildren(...nodes);
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function form(fields, initial, label, save) {
  const f = el("form");
  for (const [name,title,kind="text",hint=""] of fields) {
    const choices = Array.isArray(kind);
    const input = el(choices ? "select" : kind==="textarea" ? "textarea" : "input");
    input.name = name;
    if (choices) {
      for (const [value,caption] of kind) input.add(new Option(caption,value));
    } else if (kind!=="textarea") input.type = kind;
    const value = initial[name];
    const field = el("label",title);
    if (kind==="checkbox") {
      input.checked = !!value;
      field.prepend(input);
    } else {
      if (value!=null) input.value = Array.isArray(value) ? value.join(", ") : value;
      input.required = !["note","evidence","availability"].includes(name);
      input.placeholder = hint;
      field.append(input);
    }
    f.append(field);
  }
  const submit = el("button",label,"primary");
  submit.type = "submit";
  f.append(submit);
  f.onsubmit = e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(f));
    for (const cb of f.querySelectorAll("input[type=checkbox]")) data[cb.name] = cb.checked;
    save(data);
  };
  return f;
}
const split = value => value.split(",").map(x=>x.trim()).filter(Boolean);
function candidate(c = {}) {
  const f = form([
    ["name","Full name"],["email","Contact email","email"],["target_role","Target role"],
    ["skills","Skills, separated by commas","text","C#, ASP.NET, SQL Server"],
    ["locations","Preferred locations, separated by commas","text","Illinois, Remote"],
    ["experience","Verified experience and results","textarea"],
    ["authorization","US work authorization",[["unknown","Unconfirmed"],["opt_pending","OPT pending"],["authorized","Authorized"],["needs_sponsorship","Sponsorship required"]]],
    ["availability","Start conditions (required for pending OPT)","text","When can you start?"],
    ["future_sponsorship","Future sponsorship needed?",[["unknown","Unconfirmed"],["true","Yes"],["false","No"]]],
    ["consent","The candidate authorized application support.","checkbox"]
  ],c,"Save candidate",data=>{
    data.skills = split(data.skills);
    data.locations = split(data.locations);
    data.future_sponsorship = data.future_sponsorship==="unknown" ? null : data.future_sponsorship==="true";
    post("candidate",{...data,id:c.id});
  });
  show(c.id ? "Edit candidate" : "New candidate", f);
  if (c.id) detail.append(button("Erase candidate records",()=>{
    if (confirm("Permanently erase this candidate and all their application history?")) post("erase",{id:c.id});
  },"danger"));
}
function job() {
  show("Add a US job",form([
    ["company","Company"],["title","Job title"],["location","US location"],["remote","Remote role","checkbox"],
    ["url","Employer application URL","url","https://…"],["description","Job description","textarea"],
    ["sponsorship","Sponsorship",[["unknown","Unconfirmed"],["yes","Available"],["no","Unavailable"]]]
  ],{},"Add job",data=>post("job",{...data,country:"US"})));
}
function documentPanel(title,text) {
  const panel = el("details");
  panel.append(el("summary",title),el("pre",text||"Unavailable"));
  if (text) panel.append(button("Download .txt",()=>{
    const a = el("a");
    a.href = URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));
    a.download = title+".txt";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }));
  return panel;
}
function copyButton(label,value){
  const b=button(label,async()=>{
    try{await navigator.clipboard.writeText(value);b.textContent="Copied";setTimeout(()=>b.textContent=label,1600);}
    catch {const t=el("textarea");t.value=value;t.readOnly=true;b.after(t);t.select();}
  });
  return b;
}
import {verified} from './flow.mjs'
function guardLink(link,j) {
  if (j.demo) return;
  const revision=state.revision;
  const destination=link.href;
  link.removeAttribute("href");
  link.setAttribute("role","link");
  link.tabIndex=0;
  link.onkeydown=e=>{ if(e.key==="Enter")link.click(); };
  link.onclick=async event=>{
    event.preventDefault();
    try {
      const current=await records();
      if (current.revision!==revision || !verified(j)) throw Error();
      if (destination.startsWith("mailto:")) window.location.assign(destination);
      else window.open(destination,"_blank","noopener,noreferrer");
    } catch { notify("Refresh and verify this listing before continuing."); }
  };
}
function listingLabel(j) {
  if (j.demo) return "Demo";
  const status = verified(j) ? "Open" : j.listing==="closed" ? "Closed" : "Unverified";
  return status+" · "+(j.verified_at ? "Last verified "+j.verified_at : "No employer check yet");
}
function viewListing(j) {
  show(j.title,el("p",j.company+" · "+j.location),el("small","Sponsorship · "+j.sponsorship),
    el("p",listingLabel(j)),el("p",j.url),el("pre",j.description));
  if (j.demo) return;
  const f=form([
    ["status","Employer confirmation",[["","Choose status"],["open","Open"],["closed","Closed"]]],
    ["description","Current employer description","textarea"],
    ["evidence","Employer confirmation or source","textarea"]
  ],{description:j.description},"Record listing check",data=>post("listing",{...data,id:j.id}));
  f.elements.evidence.required=true;
  f.elements.status.onchange=()=>f.elements.description.required=f.elements.status.value==="open";
  detail.append(f);
  for (const h of [...(j.checks||[])].reverse()) detail.append(el("p",h.at+" · "+h.status+" · "+h.evidence));
}
function fitPanel(x) {
  const fit = x.fit;
  const panel = group("box fit",el("h3","Role fit · "+fit.score+"/100"));
  if (fit.matched.length) panel.append(el("p","Shared technologies · "+fit.matched.join(", ")));
  if (fit.other.length) panel.append(el("p","Other technologies in the listing · "+fit.other.join(", ")));
  const level = [fit.seniority,fit.years].filter(Boolean).join(" · ");
  if (level) panel.append(el("p","Listing mentions "+level+(fit.profileYears ? ". Profile mentions "+fit.profileYears : "")+". Check that the experience applies to this role."));
  const literal = fit.overlap!=null && fit.overlap!==x.score ? "skill overlap excluding waived terms ("+fit.overlap+"%)" : "skill overlap ("+x.score+"%)";
  const basis = fit.coverage==null ? literal : "technology coverage ("+fit.coverage+"%)";
  const technical = fit.singleMatch
    ? "Only one technology was recognized. 30% from "+basis+", 30% from "+literal
    : "60% from "+basis;
  panel.append(el("small",technical+" and 40% from AI similarity ("+x.semantic+"/100). "+
    (fit.coverage==null ? "No recognized technology requirements. " : "Preferred technologies count half. ")+"Use fit for ranking only. Verify eligibility separately."));
  return panel;
}
function openCase(x,c,j) {
  const id = x.id;
  if (['prepared','approved','applied'].includes(x.stage)) Object.assign(x,review(x,c,j));
  const problems = [...x.blockers,...x.questions];
  if (!j.demo && !verified(j)) problems.push("Applications paused. Verify the opening with the employer.");
  show(j.title,el("p",j.company+" · "+j.location),group("spread",el("strong",c.name),button("Edit candidate",()=>candidate(c))),
    group("box",el("span",x.stage,"badge"),el("h3",x.task.agent),el("p",x.task.action),el("small",x.task.due ? "Due "+x.task.due : "")),
    ...(x.fit ? [fitPanel(x)] : x.fitPending ? [el("small","AI fit pending · Using skill overlap until a scan succeeds.")] : []),
    el("p",x.score+"% of candidate skills mentioned · "+(x.evidence.join(", ")||"No matching skills")),
    documentPanel("Job description",j.description),documentPanel("Résumé",x.resume),documentPanel("Cover letter",x.cover_letter));
  if (x.mailTo) detail.append(el("p","Email to "+x.mailTo+" · "+x.mailStatus));
  const optionsForMail=drafts(x,c,j,state.items);
  if (x.stage==="approved" && c.consent && !problems.length && !x.mailTo) {
    detail.append(group("cluster",copyButton("Copy name",c.name),copyButton("Copy email",c.email),copyButton("Copy résumé",x.resume),copyButton("Copy letter",x.cover_letter)));
    if (!optionsForMail.length) detail.append(el("small","Use the employer portal. No verified application email is available here."));
  }
  if (!c.demo && optionsForMail.length) {
    for (const d of optionsForMail) {
      const link=el("a",d.applied?"Open follow-up draft":"Open application draft","link");
      link.href=d.href;
      guardLink(link,j);
      detail.append(group("box",el("b",d.email),el("p",d.applied?"Check for replies first. Send only once if permitted.":"Verify the posting accepts applications here. Review the sender and contents before sending."),
        group("cluster",link,copyButton("Copy full draft",d.full)),
        el("small",d.short?"Large packet. Paste the full draft or attach your résumé before sending.":"Opening a draft sends nothing. Record delivery separately.")));
    }
    if (state.cloud && x.stage==="approved" && state.mailReady && state.mailSender) {
      const queue=form([["email","Employer address",optionsForMail.map(d=>[d.email,d.email])],
       ["confirmed","The candidate approved this packet from "+state.mailSender+" and one follow-up after five business days. I verified the address and have not sent this manually.","checkbox"]],{},"Queue email for verification",d=>post("queue",{...d,id,sender:state.mailSender}));
      queue.elements.confirmed.required=true;
      detail.append(queue);
    }
  }
  if (!j.demo) detail.append(el("p",listingLabel(j)),button("Check listing",()=>viewListing(j)));
  if (x.brief) detail.append(documentPanel("Preparation brief",x.brief));
  if (state.ai) detail.append(button("Prepare AI brief",()=>post("brief",{id})));
  if (!c.consent) detail.append(el("p","Candidate consent is required before approval or submission.","alert"));
  for (const p of problems) detail.append(el("p",p,"alert"));
  if (c.consent && !x.blockers.length && ['prepared','approved'].includes(x.stage) && x.requirements.length) {
    detail.append(el("h3","Eligibility review · "+x.questions.length+" unresolved"),
      el("small",(state.cloud ? "Cloud verification times use the server clock. " : "Local times use this device clock and stay in this browser. ")+ "Editing an approved case resets approval and stops queued mail."));
    for (const question of x.requirements) {
      const answer = x.answers?.find(a=>a.question===question);
      const box = el("details");
      box.append(el("summary",(answer?.status || "unanswered")+" · "+question));
      if (answer) box.append(el("p",[answer.response,answer.evidence,answer.source,answer.at].join(" · ")));
      const fields = [
        ["status","Answer",[["","Select answer"],["confirmed","Confirmed"],["denied","Denied"],["uncertain","Uncertain"]]],
        ["source","Source","text","Employer email or posting reference"],
        ["evidence","Evidence for this question","textarea"]
      ];
      if (answer?.status==="conflict") fields.push(["resolve","Resolve conflicting answers with new evidence","checkbox"]);
      const verify = form(fields,{},"Save answer",data=>post("verify",{id,question,...data}));
      verify.elements.evidence.required = true;
      box.append(verify);
      detail.append(box);
    }
  }
  if (x.stage==="approved" && !x.mailTo && c.consent && !problems.length && /^https:\/\//i.test(j.url)) {
    const link = el("a","Open employer application ↗","link");
    link.href = j.url;
    guardLink(link,j);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    detail.append(link,el("small","Submit directly with the employer. Record the confirmation below."));
  }
  const choices = stages[x.stage] || [];
  if (choices.length) {
    const options = [...choices,"withdrawn"].filter(s=>!["approved","applied"].includes(s)||(!problems.length&&c.consent));
    const f = form([
      ["target","Record an event",options.map(s=>[s,s===x.stage ? "Update "+s : s[0].toUpperCase()+s.slice(1)])],
      ["note","Notes or feedback","textarea"],["evidence","Confirmation or receipt","textarea"]
    ],{},"Record event",data=>post("transition",{id,...data}));
    f.id = "advance";
    const update = ()=>{
      const t = f.elements.target.value;
      f.elements.evidence.required = ["applied","offer","accepted","placed"].includes(t);
      f.elements.evidence.placeholder = t==="placed" ? "Started work on YYYY-MM-DD" : f.elements.evidence.required ? "Required evidence" : "Optional";
      f.elements.note.required = ["withdrawn","rejected"].includes(t) || t===x.stage;
    };
    f.elements.target.onchange = update;
    update();
    detail.append(el("small","Record only confirmed events. Approval means the candidate reviewed and approved this application."),f);
  }
  detail.append(el("h3","Activity"));
  for (const h of [...x.history].reverse()) detail.append(group("box",el("b",h.stage),el("small",h.at),el("p",[h.note,h.evidence].filter(Boolean).join(" · "))));
}
function render() {
  if (!state) return;
  const {candidates,jobs,items,boards} = state;
  $("#mode").textContent=state.cloud ? "Cloud desk · Hourly scan · "+(state.last_scan?new Date(state.last_scan).toLocaleString():"Waiting")+" · "+state.health : "Local desk · Saved in this browser only. Switch to Cloud desk for hourly agents.";
  if(state.cloud) $("#mode").textContent+=state.mailReady?" · Mail verified":" · Mail paused. Drafts available.";
  $("#mailbox").hidden=!state.cloud;
  $("#mailbox").textContent=state.activated?"Mailbox":"Verify mailbox";
  $("#connect").textContent=state.cloud?"Lock cloud":"Cloud desk";
  const cards = [
    ["Candidates",candidates.length], ["US jobs",jobs.length],
    ["Applied",items.filter(x=>x.history.some(h=>h.stage==="applied")).length], ["Offers",items.filter(x=>x.history.some(h=>h.stage==="offer")).length],
    ["Interviews",items.filter(x=>x.history.some(h=>h.stage==="interview")).length],
    ["Placements",items.filter(x=>x.stage==="placed").length]
  ];
  $("#metrics").replaceChildren(...cards.map(([name,total])=>group("stat",el("small",name),el("b",total))));
  for (const tab of document.querySelectorAll("[data-view]")) {
    tab.classList.toggle("active",tab.dataset.view===view);
    if (tab.dataset.view===view) $("#title").textContent=tab.textContent;
  }
  stage.hidden = view!=="queue";
  search.hidden = view==="sources";
  const match = (...words)=>words.join(" ").toLowerCase().includes(search.value.trim().toLowerCase());
  list.replaceChildren();
  if (view==="sources") {
    list.append(group("row spread",pair("Public employer boards","Greenhouse example: stripe. Select Sync now to import US jobs."),group("cluster",
      button("Sync now",()=>post("sync")),
      button("+ Add board",()=>show("Connect employer board",form([
        ["provider","Provider",[["greenhouse","Greenhouse"],["lever","Lever"]]],["board","Board slug","text","Employer identifier from the board URL"]
      ],{},"Connect",data=>post("board",data))),"primary"))));
    for (const b of boards) list.append(group("row spread",pair(b.board+" · "+b.provider,b.status),
      button("Remove",()=>{if(confirm("Stop scanning this board? Imported jobs will remain."))post("remove_board",{id:b.id});})));
  } else if (view==="jobs") {
    const visible = jobs.filter(j=>match(j.company,j.title,j.location,j.description));
    if (visible.length) list.append(button("Preview CareerDesk export",async ()=>{
      try {
        const {preview} = await import("./export.mjs");
        preview(visible,verified,{show,el,button});
      } catch { notify("Could not prepare the export. Refresh and try again."); }
    }));
    for (const j of visible) {
      list.append(group("row spread",pair(j.title,j.company+" · "+j.location+(j.remote?" · Remote":"")),
        el("small",listingLabel(j)),button("View job",()=>viewListing(j))));
    }
  } else if (view==="candidates") {
    for(const c of candidates) if (match(c.name,c.email,c.target_role,...c.skills)) {
      list.append(group("row spread",pair(c.name,c.target_role+" · "+c.skills.join(", ")),
        group("cluster",el("span",c.consent?"Consent recorded":"Paused","badge"),button("Edit profile",()=>candidate(c)))));
    }
  } else {
    const people = new Map(candidates.map(c=>[c.id,c]));
    const roles = new Map(jobs.map(j=>[j.id,j]));
    const rank = x=>x.fit?.score ?? x.score;
    for(const x of [...items].sort((a,b)=>rank(b)-rank(a) || b.score-a.score)) {
      const c=people.get(x.candidate_id),j=roles.get(x.job_id);
      if (!c || !j || (stage.value && x.stage!==stage.value) || !match(c.name,j.company,j.title,j.location,x.task.agent,...x.evidence)) continue;
      const row = button("",()=>openCase(x,c,j),"case");
      row.append(pair(c.name,c.target_role),pair(j.title,j.company+" · "+j.location),
        group("",el("span",x.stage,"badge"),
          ...(x.fit ? [el("strong","Fit "+x.fit.score+"/100","fit-score")] : x.fitPending ? [el("small","AI fit pending")] : []),
          el("small",x.score+"% skill overlap")),
        !j.demo && (!verified(j) || x.outreachPaused) && ["prepared","approved","applied"].includes(x.stage)
          ? pair("Outreach paused",listingLabel(j)) : pair(x.task.agent+(x.task.due?" · "+x.task.due:""),x.task.action),el("span","→","arrow"));
      list.append(row);
    }
  }
  if (!list.children.length) {
    if (view==="queue" && candidates.length && !candidates.some(c=>c.consent)) {
      list.append(group("empty",el("h2","Matching paused"),el("p","Record candidate consent before preparing applications."),button("Review candidates",()=>switchView("candidates"))));
      return;
    }
    const blank = group("empty");
    if (search.value || (view==="queue" && stage.value)) {
      blank.append(el("h2","No results"),button("Clear filters",()=>switchView(view)));
    } else if (view==="candidates" || (view==="queue" && !candidates.length)) {
      blank.append(el("h2","Start with a candidate"),el("p","Add a profile and a US job to prepare a résumé, check requirements and assign the next task."),button("Add candidate",()=>candidate(),"primary"));
      if (!jobs.length && !boards.length) {
        const demo = button("Explore sample cases",()=>{switchView("queue");post("demo");});
        demo.id = "demo";
        blank.append(" ",demo);
      }
    } else {
      blank.append(el("h2","Add a US opening"),el("p","Enter a listing or connect an employer board. Sample records stay separate from real applications."),button("Add job",job,"primary")," ",button("Connect sources",()=>switchView("sources")));
    }
    list.append(blank);
  }
}
function switchView(next) {
  view=next;
  search.value=stage.value="";
  render();
}
for(const tab of document.querySelectorAll("[data-view]")) tab.onclick=()=>switchView(tab.dataset.view);
stage.add(new Option("All stages",""));
for(const name of Object.keys(stages)) stage.add(new Option(name[0].toUpperCase()+name.slice(1),name));
stage.onchange=render;
search.oninput=render;
$("#date").textContent=new Intl.DateTimeFormat("en-US",{dateStyle:"full"}).format(new Date());
$("#candidate").onclick=()=>candidate();
$("#job").onclick=job;
$("#close").onclick=()=>modal.close();
$("#refresh").onclick=()=>load().catch(e=>notify(e.message));
$("#mailbox").onclick=async()=>{
  if(!state.cloud)return;
  show("Staffing mailbox", el("p",state.mailSender||"Mailbox not configured"));
  if(!state.activated){
    const f=form([["code","AgentMail verification code","password","Six digits"],
      ["received","I received the Staffing Desk delivery test SD68 in my personal inbox.","checkbox"]],{},"Verify mailbox",data=>post("verifyMail",data));
    f.elements.code.inputMode="numeric";
    f.elements.code.pattern="[0-9]{6}";
    f.elements.code.autocomplete="one-time-code";
    f.elements.received.required=true;
    detail.append(el("small","Use the code from AgentMail. No Gmail sign-in required. The code goes to the verification service and is not saved in the desk."),f);
  }
  const panel=group("box",el("h3","Recent messages"));
  detail.append(panel);
  try {
    const {messages}=await rpc("inbox");
    for(const m of messages)panel.append(group("box",el("b",m.subject||"(no subject)"),el("small",String(m.from)+" · "+new Date(m.timestamp).toLocaleString()),el("p",m.preview||""),el("small",(m.labels||[]).join(" · "))));
    if(!messages.length)panel.append(el("p","No messages yet."));
  }catch(e){panel.append(el("p",e.message,"alert"))}
};
$("#connect").onclick=()=>{
 if(cloudKey){sessionStorage.removeItem('office:cloud');location.reload();return}
 const f=form([["key","Operator key","password","Paste the 48-character value"]],{},"Unlock cloud",async data=>{
  if(submit.disabled)return;
  const value=data.key.trim();
  input.value="";
  // The operator credential is 24 bytes encoded as hex. Never send a worker key.
  if(!/^[0-9a-fA-F]{48}$/.test(value)){
   notify("Use the 48-character staffing_operator value from Vault. Only digits and letters A–F are valid.");
   input.focus();
   return;
  }
  const key=value.toLowerCase();
  submit.disabled=input.disabled=true;
  submit.textContent="Checking key…";
  $("#error").textContent="";
  try{
   // Verify the proposed key without touching the active session or local records.
   const next=await rpc("state",{},undefined,key);
   if(!modal.open || !f.isConnected)return;
   if(next.cloud!==true)throw Error("Could not confirm the cloud workspace. Try again.");
   sessionStorage.setItem("office:cloud",key);
   cloudKey=key;
   state=next;
   modal.close();
   switchView("queue");
  }catch(e){
   if(modal.open && f.isConnected){
    submit.disabled=input.disabled=false;
    submit.textContent="Unlock cloud";
    notify(e.message);
    input.focus();
   }
  }
 });
 const input=f.elements.key, submit=f.querySelector("button[type=submit]");
 input.autocomplete="off";
 input.autocapitalize="none";
 input.spellcheck=false;
 input.oninput=()=>{$("#error").textContent=""};
 modal.addEventListener("close",()=>{input.value=""},{once:true});
 const link=el("a","Open Supabase Vault","link");
 link.href="https://supabase.com/dashboard/project/szalpqiidotcpkvzawuz/integrations/vault/secrets";link.target="_blank";link.rel="noreferrer";
 show("Cloud desk",el("p","Open Vault, find staffing_operator and copy its decrypted value. Keep your account password and worker key private."),link,f,el("small","Cloud access lasts in this tab until you lock it. Local records stay separate."));
};
load().catch(e=>{list.textContent=e.message;if(cloudKey){$("#connect").textContent="Return to local desk";}});

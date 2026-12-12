"use strict";

const DATA_URL = "./data/permits.json";
const COVERAGE_URL = "./data/coverage.json";
const LENEXA_PLANNING_URL = "./data/lenexa_planning.json";
const LENEXA_PORTAL_URL = "https://aca-prod.accela.com/LENEXA/Default.aspx";
const SOURCE_MONITOR_URL = "./data/source_health.json";
const WORKFLOW_URL = "https://github.com/destrynielsen-maker/Kansas-Missouri-Corey/actions/workflows/refresh.yml";
const els = {};
const fields = ["search","state","category","days","score","sort","activity","followup","viewmode"];
const municipalIssuers = new Set(["Kansas City, MO","Overland Park, KS","Olathe, KS","Independence, MO","Lee's Summit, MO"]);
let geography = null;
let snapshot = null;
let filtered = [];
let filteredPermits = [];
let siteRowsById = new Map();
let lenexaPlanning = null;
let lenexaFiltered = [];
let pageNumber = 1;

function el(id){ return document.getElementById(id); }
function text(id,value){ el(id).textContent = value; }
function asString(v){ return v == null ? "" : String(v); }
function safeLink(url){ return typeof url === "string" && /^https:\/\/[A-Za-z0-9.-]+(?=[:/]|$)/.test(url) ? url : null; }
function recordEvidence(item){
  return RecordView.links([
    {url:item.link_kind==="record"?item.permit_url:null,kind:"record"},
    {url:item.source_url_scope!=="dataset"?item.source_url:null,kind:"data"},
    {url:item.link_kind==="search"?item.permit_url:null,kind:"search"},
    {url:item.source_url_scope==="dataset"?item.source_url:null,kind:"dataset"}
  ]);
}
function localRecordLink(item,planning=false){
  return "record.html?"+new URLSearchParams({id:item.id,...(planning?{view:"planning"}:{})});
}
function dateLocal(iso){
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const p=iso.split("-").map(Number);
  return new Date(p[0],p[1]-1,p[2]);
}
const valuationCurrency = new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
function money(n){ return typeof n === "number" && Number.isFinite(n) ? valuationCurrency.format(n) : "Not reported"; }
function toast(message){
  const t=el("toast"); t.textContent=message; t.style.display="block";
  clearTimeout(toast.timer); toast.timer=setTimeout(function(){t.style.display="none";},3200);
}
function cell(row,value,className){
  const c=document.createElement("td");
  if(className)c.className=className;
  c.textContent=asString(value);
  row.appendChild(c);
  return c;
}
function linkCell(row,url,label,kind,permitNo){
  const c=document.createElement("td");
  const target=safeLink(url);
  if(target){
    const a=document.createElement("a");
    a.href=target; a.target="_blank"; a.rel="noopener noreferrer"; a.textContent=label;
    a.className=kind==="source"?"source-link":"primary-permit";
    a.title=kind==="source"?"Official agency data; may open the full dataset, not a single permit record":kind==="search"?"Public portal search: enter permit number; not a direct record":"Agency-published direct record";
    c.appendChild(a);
  }else c.textContent="Not available";
  if(kind==="search" && permitNo){
    const copy=document.createElement("button");
    copy.type="button";copy.className="copy";copy.textContent="Copy " + permitNo;
    copy.addEventListener("click",function(){
      if(navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(permitNo).then(function(){toast("Copied permit " + permitNo);}).catch(function(){toast("Permit number: " + permitNo);});
      }else toast("Permit number: " + permitNo);
    });
    c.appendChild(copy);
  }
  row.appendChild(c);
}
function daysSinceIssued(issued){
  const date=dateLocal(issued);
  if(!date)return null;
  const now=new Date();now.setHours(0,0,0,0);
  return Math.max(0,Math.floor((now-date)/86400000));
}
function followupBand(age){
  if(age==null)return {key:"unknown",text:"Date unavailable",className:"later"};
  if(age<=7)return {key:"0-7",text:"Contact now",className:""};
  if(age<=30)return {key:"8-30",text:"Contact this week",className:""};
  if(age<=90)return {key:"31-90",text:"Follow up",className:"middle"};
  return {key:"91+",text:"Older prospect",className:"later"};
}
function evidenceKind(item){
  if(item.inspection_evidence==="inspection_recorded" && item.last_inspection_date)return "inspection_recorded";
  if(item.inspection_evidence==="date_not_reported")return "date_not_reported";
  return "field_not_published";
}
function followupCell(row,item){
  const td=cell(row,"");
  const badge=document.createElement("span");
  const bucket=followupBand(daysSinceIssued(item.issued));
  badge.className="followup-tag "+bucket.className;
  badge.textContent=bucket.text;td.appendChild(badge);
  const note=document.createElement("span");
  note.className="activity-note";
  const age=daysSinceIssued(item.issued);
  note.textContent=age===null?"Issue date unknown":age+" day"+(age===1?"":"s")+" since issued";
  td.appendChild(note);
}
function officialActivityCell(row,item){
  const td=cell(row,"");
  const label=document.createElement("span");
  const note=document.createElement("span");
  note.className="activity-note";
  if(evidenceKind(item)==="inspection_recorded"){
    label.className="activity-label";label.textContent="Inspection recorded";
    note.textContent="Last: "+item.last_inspection_date;
  }else if(evidenceKind(item)==="date_not_reported"){
    label.className="activity-muted";label.textContent="No inspection date";
    note.textContent="Agency field is blank";
  }else{
    label.className="activity-muted";label.textContent="Not published";
    note.textContent="No inspection field in source";
  }
  td.appendChild(label);td.appendChild(note);
}
function otherDatesCell(row,item){
  const td=cell(row,"");
  const parts=[];
  if(item.application_date)parts.push("Applied "+item.application_date);
  if(item.expiration_date)parts.push("Expires "+item.expiration_date);
  if(!parts.length){td.textContent="Not published";td.className="city";return;}
  for(const part of parts){
    const span=document.createElement("span");
    span.className="activity-note";span.textContent=part;td.appendChild(span);
  }
}

function siteKey(item){
  // The server refuses fuzzy matches. Without a vetted server site ID,
  // do NOT merge different permits based on a guess in the browser.
  return typeof item.site_group_id==="string" && item.site_group_id.startsWith("site-")
    ? item.site_group_id : "permit:"+asString(item.id);
}
function groupSiteRows(rows){
  const groups=new Map();
  for(const row of rows){
    const key=siteKey(row);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(row);
  }
  return groups;
}
function siteMatchCell(row,item){
  const td=cell(row,"");
  const members=siteRowsById.get(siteKey(item))||[item];
  if(item.site_group_basis==="unverified_address"){
    td.textContent="Address unverified";
    td.className="city";return;
  }
  const label=document.createElement("span");
  label.className=members.length>1?"sitecount":"activity-muted";
  label.textContent=members.length===1?"1 permit in filter":members.length+" permits at same address";
  td.appendChild(label);
  if(members.length>1){
    const details=document.createElement("details");
    details.className="sitedetails";
    const summary=document.createElement("summary");
    summary.textContent="Show matching permit numbers";
    details.appendChild(summary);
    const list=document.createElement("ul");
    for(const member of members){
      const li=document.createElement("li");
      const link=document.createElement("a");link.href=localRecordLink(member);link.textContent=member.permit_number;
      li.appendChild(link);
      if(member.id===item.id)li.appendChild(document.createTextNode(" (displayed)"));
      list.appendChild(li);
    }
    details.appendChild(list);
    td.appendChild(details);
  }
}

function renderTable(rows){
  const tbody=el("leadrows"); tbody.replaceChildren();
  const page=RecordView.pageWindow(rows.length,el("page-size").value,pageNumber);
  pageNumber=page.page;
  el("previous-page").disabled=page.page===1;
  el("next-page").disabled=page.page===page.pages;
  text("page-summary","Page "+page.page+" of "+page.pages);
  const shown=rows.length?(page.start+1).toLocaleString()+"–"+page.end.toLocaleString():"0";
  text("row-limit","Shown "+shown+" of "+rows.length.toLocaleString()+" matching "+(el("viewmode").value==="site"?"sites":"permit records")+". CSV includes the complete matching view.");
  if(!snapshot||!snapshot.generated_at)text("row-limit","Record counts are unavailable until a validated snapshot loads.");
  if (!rows.length){
    const tr=document.createElement("tr");
    const td=cell(tr,snapshot && snapshot.generated_at?"No permits match these filters. Try a larger date window or a different city.":"No verified data snapshot yet. Run the GitHub refresh workflow to populate this dashboard.","empty");
    td.colSpan=13; tbody.appendChild(tr);return;
  }
  const headings=Array.from(el("permit-table").tHead.rows[0].cells,heading=>heading.textContent);
  const showScores=el("viewmode").value==="site";
  const display=rows.slice(page.start,page.end);
  const frag=document.createDocumentFragment();
  for (const item of display){
    const tr=document.createElement("tr");
    tr.dataset.permitId=item.id;
    const score=cell(tr,"");
    score.hidden=!showScores;
    const mark=document.createElement("span");
    mark.className="score " + (item.score>=75?"high":item.score>=50?"mid":"");
    mark.textContent=asString(item.score);score.appendChild(mark);
    cell(tr,item.issued || "—");
    const idCell=cell(tr,"");
    const number=document.createElement("div");
    number.className="permitno";
    const evidence=recordEvidence(item),primary=evidence[0];
    if(primary){
      const official=document.createElement("a");official.href=primary.url;official.target="_blank";official.rel="noopener noreferrer";
      official.textContent=item.permit_number||"Official evidence";official.title=primary.label;number.appendChild(official);
      const kind=document.createElement("small");kind.className="activity-note";kind.textContent=primary.label;number.appendChild(kind);
    }else number.textContent=item.permit_number||"—";
    idCell.appendChild(number);
    const details=document.createElement("a");details.href=localRecordLink(item);details.textContent="View full details";details.className="record-detail-link";idCell.appendChild(details);
    if(item.project){
      const project=document.createElement("div");
      project.className="project";project.textContent=item.project;project.title=item.project;
      idCell.appendChild(project);
    }
    siteMatchCell(tr,item);
    cell(tr,item.address || "Address not published");
    cell(tr,item.jurisdiction || "—","city");
    const typecell=cell(tr,"");
    const pill=document.createElement("span");
    pill.className="type " + (item.category==="Single-family"?"Single-family":item.category==="Multifamily"?"Multifamily":item.category==="Commercial"?"Commercial":"");
    pill.textContent=item.category||"Other";
    typecell.appendChild(pill);
    cell(tr,money(item.valuation));
    officialActivityCell(tr,item);
    otherDatesCell(tr,item);
    followupCell(tr,item);
    linkCell(tr,item.permit_url,item.link_kind==="record"?"View permit ↗":"Search permit ↗",item.link_kind,item.permit_number);
    linkCell(tr,item.source_url,item.source_url_scope==="dataset"?"Raw dataset ↗":"Raw source ↗","source");
    Array.from(tr.cells).forEach(function(td,index){
      td.dataset.label=headings[index];
      const content=document.createElement("div");
      content.className="cell-content";
      content.append(...td.childNodes);
      td.appendChild(content);
    });
    frag.appendChild(tr);
  }
  tbody.appendChild(frag);
}
function setGeographyOptions(){
  const state=el("state").value;
  geography.setRecords((snapshot?.permits||[]).filter(function(row){return !state||row.state===state;}));
}
function showAllPublishedPermits(){
  for(const id of ["search","state","category","activity","followup"])el(id).value="";
  el("days").value="0";el("score").value="0";el("sort").value="newest";el("viewmode").value="permit";
  el("advanced-filters").open=false;
  geography.clear();setGeographyOptions();applyFilters();
}
function renderMatchingSummary(siteView,days,score){
  const count=filtered.length;
  const families=filtered.filter(row=>row.category==="Single-family").length;
  const multifamily=filtered.filter(row=>row.category==="Multifamily").length;
  const commercial=filtered.filter(row=>row.category==="Commercial").length;
  const other=count-families-multifamily-commercial;
  const additions=filtered.filter(row=>row.category==="Addition").length;
  const reported=filtered.filter(row=>typeof row.valuation==="number"&&Number.isFinite(row.valuation));
  const valuation=reported.reduce((total,row)=>total+row.valuation,0);
  text("published-inventory",snapshot.permits.length.toLocaleString());
  text("matching-label",siteView?"Matching sites":"Matching permits");
  text("metric-total",count.toLocaleString());
  text("metric-homes",families.toLocaleString());
  text("metric-multis",multifamily.toLocaleString());
  text("metric-commercial",commercial.toLocaleString());
  el("metric-other-card").hidden=other===0;
  text("metric-other-label",other===additions?"Additions":"Other types");
  text("metric-other",other.toLocaleString());
  text("valuation-label",siteView?"Representative permit valuation":"Reported permit valuation");
  text("metric-valuation",reported.length?money(valuation):"—");
  text("metric-valuation-coverage","Value reported for "+reported.length.toLocaleString()+" of "+count.toLocaleString()+" records");
  text("metric-sites",siteRowsById.size.toLocaleString());
  text("metric-priority",filtered.filter(row=>row.score>=75).length.toLocaleString());
  text("metric-inspections",filtered.filter(row=>evidenceKind(row)==="inspection_recorded").length.toLocaleString());
  text("results-heading",siteView?"Sales opportunities":"Building permits");
  el("site-basis").hidden=!siteView;
  text("active-filters",(days?"Last "+days+" days":"All published issuance dates")+
    (score?" · Minimum score "+score+"+":""));
  const records=filteredPermits.length.toLocaleString()+" matching permits";
  text("resultcount",siteView?count.toLocaleString()+" matching sites · "+records:records);
}
function applyFilters(){
  pageNumber=1;
  if(!snapshot || !snapshot.generated_at){
    renderTable([]);text("resultcount","Awaiting initial validated feed run."); return;
  }
  const q=el("search").value.trim().toLowerCase();
  const state=el("state").value;
  const cat=el("category").value;
  const days=Number(el("days").value);
  const siteView=el("viewmode").value==="site";
  const score=siteView?Number(el("score").value):0;
  const activity=el("activity").value;
  const followup=el("followup").value;
  const today=new Date();today.setHours(0,0,0,0);
  filteredPermits=(snapshot.permits||[]).filter(function(p){
    if(state && p.state!==state) return false;
    if(!geography.matches(p)) return false;
    if(cat && p.category!==cat) return false;
    if((p.score||0)<score) return false;
    if(activity && evidenceKind(p)!==activity)return false;
    if(followup && followupBand(daysSinceIssued(p.issued)).key!==followup)return false;
    const d=dateLocal(p.issued);
    if(days>0 && (!d || Math.floor((today-d)/86400000)>days)) return false;
    if(q && ![p.permit_number,p.address,p.jurisdiction,p.project,p.work_class,p.permit_type,p.county].some(function(x){return asString(x).toLowerCase().includes(q);}))return false;
    return true;
  });
  const order=el("sort").value;
  filteredPermits.sort(function(a,b){
    if(order==="newest") return asString(b.issued).localeCompare(asString(a.issued))||b.score-a.score;
    if(order==="value") return (b.valuation||0)-(a.valuation||0)||b.score-a.score;
    if(order==="activity") return asString(b.last_inspection_date||b.issued).localeCompare(asString(a.last_inspection_date||a.issued))||b.score-a.score;
    if(order==="followup") return asString(b.issued).localeCompare(asString(a.issued))||b.score-a.score;
    return b.score-a.score||asString(b.issued).localeCompare(asString(a.issued));
  });
  siteRowsById=groupSiteRows(filteredPermits);
  filtered=siteView?Array.from(siteRowsById.values(),group=>group[0]):filteredPermits.slice();
  el("site-score-heading").hidden=!siteView;
  el("score-control").hidden=!siteView;
  el("score-sort").hidden=!siteView;
  el("score-sort").disabled=!siteView;
  renderMatchingSummary(siteView,days,score);
  renderTable(filtered);el("export").disabled=!filtered.length;
}
function csvEsc(v){
  let str=asString(v);
  if(/^\s*[=+\-@]/.test(str))str="'"+str;
  return '"' + str.replace(/"/g,'""') + '"';
}
function exportCsv(){
  if(!filtered.length)return;
  const columns=[
    ["Score","score"],["Issued","issued"],["State","state"],["Jurisdiction","jurisdiction"],["County","county"],
    ["Permit number","permit_number"],["Site group ID","site_group_id"],["Site match evidence","site_group_basis"],
    ["Site permits - 120 day source","site_permit_count"],["Site permits in selected filters","_site_count"],
    ["Related permit numbers in selected filters","_site_numbers"],["Project","project"],["Address","address"],["Category","category"],
    ["Permit type","permit_type"],["Work class","work_class"],["Status","status"],["Valuation","valuation"],
    ["Units","units"],["Square feet","square_feet"],["Application date","application_date"],["Last inspection","last_inspection_date"],["Expiration date","expiration_date"],["Activity evidence","inspection_evidence"],["Start date - verified only","start_date"],["Timeline warnings","timeline_warnings"],["Public permit / search","permit_url"],
    ["Link type","link_kind"],["Raw data scope","source_url_scope"],["Permit status evidence","status_source"],["Raw source data","source_url"]];
  columns.push(["Sales follow-up suggestion","_followup"]);
  const lines=[columns.map(function(x){return csvEsc(x[0]);}).join(",")];
  for(const r of filtered)lines.push(columns.map(function(x){
    const key=x[1], members=siteRowsById.get(siteKey(r))||[r];
    const val=key==="_followup"?followupBand(daysSinceIssued(r.issued)).text
      :key==="_site_count"?members.length
      :key==="_site_numbers"?members.map(function(p){return p.permit_number;}).join("; ")
      :key==="timeline_warnings"?(r.timeline_warnings||[]).join("; ")
      :r[key];
    return csvEsc(val);
  }).join(","));
  const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob);
  const a=document.createElement("a");a.href=url;a.download="kc-metro-"+el("viewmode").value+"-leads-"+new Date().toISOString().slice(0,10)+".csv";
  document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
}
function renderCoverage(data, monitor=null){
  const panel=el("coverage-grid");panel.replaceChildren();
  text("source-monitor-status","The public GIS review is unavailable.");
  const statuses=new Map((snapshot?.sources||[]).map(function(s){return [s.key,s];}));
  for(const source of data.sources||[]){
    const box=document.createElement("article");box.className="coverage-card";
    const head=document.createElement("div");head.className="coverage-head";
    const names=document.createElement("div");const name=document.createElement("strong");name.textContent=source.name;names.appendChild(name);
    const sub=document.createElement("small");sub.textContent=source.region;names.appendChild(sub);head.appendChild(names);
    const status=document.createElement("span");
    const live=statuses.get(source.key);
    status.className="status "+(live?"good":(source.mode==="automated"||source.mode==="candidate")?"pending":"");
    status.textContent=live?"Snapshot loaded":source.mode==="automated"?"Feed configured":source.mode==="candidate"?"API verification":source.mode==="planning"?"Planning leads · not permits":"Public source only";
    head.appendChild(status);box.appendChild(head);
    const desc=document.createElement("p");
    desc.textContent=live ? (live.count+" recent records • latest issue "+(live.latest_issue||"unknown")) : source.note;
    box.appendChild(desc);
    if(source.key==="kck" && monitor && monitor.jurisdiction==="Kansas City, KS / Wyandotte County"){
      const count=monitor.catalogs&&Array.isArray(monitor.catalogs)
        ? monitor.catalogs.reduce(function(n,c){return n+(Number.isInteger(c.services_checked)?c.services_checked:0);},0):0;
      const stamp=typeof monitor.checked_at_utc==="string"?monitor.checked_at_utc.slice(0,10):"unknown";
      const label=monitor.source_status==="no_permit_named_service_in_reviewed_public_catalogs"
        ? "No permit-named API found in checked GIS folders"
        : monitor.source_status==="candidate_service_names_require_validation"
        ? "Possible GIS permit service requires validation"
        : "Public GIS review incomplete";
      text("source-monitor-status","GIS check "+stamp+": "+label+" ("+count+" services examined). Additional catalogs may exist.");
    }
    const links=document.createElement("div");links.className="coverage-links";
    for(const item of [["Official data",source.source_url],["Public search",source.portal_url],["Monthly reports",source.reports_url]]){
      const url=safeLink(item[1]);if(!url)continue;
      const a=document.createElement("a");a.href=url;a.target="_blank";a.rel="noopener noreferrer";a.textContent=item[0]+" ↗";
      links.appendChild(a);
    }
    box.appendChild(links);panel.appendChild(box);
  }
}
const snapshotTime = new Intl.DateTimeFormat("en-US",{
  timeZone:"America/Denver",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"
});

async function loadPermitSnapshot(){
  const status=el("snapshot-status");
  const previous=snapshot;
  status.textContent="Loading official source snapshot…";
  try{
    const response=await fetch(DATA_URL+"?v="+Date.now(),{cache:"no-store"});
    if(!response.ok)throw new Error("Snapshot HTTP "+response.status);
    const data=await response.json();
    if(!data || !Array.isArray(data.permits) || !Array.isArray(data.sources) ||
      !Number.isFinite(Date.parse(data.generated_at)) || data.permits.some(row=>!row || typeof row.id!=="string")){
      throw new Error("Invalid snapshot structure");
    }
    snapshot=data;
    text("source-feed-count",String(data.sources.length));
    const age=(Date.now()-new Date(data.generated_at).getTime())/3600000;
    const when=snapshotTime.format(new Date(data.generated_at));
    status.textContent="Snapshot "+when+(age>48?" • STALE — refresh needed":" • Ready");
    setGeographyOptions();
    applyFilters();
  }catch(err){
    snapshot=previous;
    if(previous){
      status.textContent="Reload failed. Showing snapshot from "+snapshotTime.format(new Date(previous.generated_at))+".";
      toast("Could not reload the published snapshot.");
      return;
    }
    filtered=[];
    filteredPermits=[];
    siteRowsById=new Map();
    for(const id of ["source-feed-count","published-inventory","metric-total","metric-sites","metric-homes",
      "metric-multis","metric-commercial","metric-other","metric-priority","metric-inspections","metric-valuation"]){
      text(id,"—");
    }
    el("metric-other-card").hidden=true;
    text("metric-valuation-coverage","Reported valuation unavailable.");
    text("active-filters","");
    status.textContent="Published snapshot unavailable.";
    text("resultcount","Permit results are unavailable until the published snapshot loads.");
    renderTable([]);
    el("export").disabled=true;
    toast("Could not load the published snapshot.");
  }
}

async function loadCoverage(){
  try{
    const response=await fetch(COVERAGE_URL,{cache:"no-store"});
    if(!response.ok)throw new Error("Coverage registry unavailable");
    const info=await response.json();
    let monitor=null;
    try{
      const result=await fetch(SOURCE_MONITOR_URL+"?v="+Date.now(),{cache:"no-store"});
      if(result.ok)monitor=await result.json();
    }catch(err){ /* Optional monitoring report; primary city results remain usable. */ }
    renderCoverage(info,monitor);
  }catch(err){
    text("coverage-grid","Source registry could not be loaded.");
  }
}

async function load(){
  const reload=el("reload");
  if(reload.disabled)return;
  reload.disabled=true;
  try{
    await loadPermitSnapshot();
    await loadCoverage();
  }finally{
    reload.disabled=false;
  }
}

function validateLenexaPlanning(data){
  if(!data || data.verified_permit_feed!==false || data.permit_records_in_dataset!==0) return false;
  if(data.jurisdiction!=="Lenexa, KS" || !/^\d{4}-\d{2}-\d{2}$/.test(data.reviewed_on||""))return false;
  if(data.source_url!=="https://www.lenexa.com/Government/Boards-Commissions/Planning-Commission")return false;
  if(!Array.isArray(data.opportunities)||!data.opportunities.length||data.opportunities.length>150)return false;
  const ids=new Set();
  for(const o of data.opportunities){
    if(!o || typeof o.id!=="string" || !o.id.startsWith("lenexa-plan-")||ids.has(o.id))return false;
    ids.add(o.id);
    for(const key of ["project","location","category","planning_stage","proposed_work"]){
      if(typeof o[key]!=="string" || !o[key].trim())return false;
    }
    if(!["Pending","On hold"].includes(o.application_status))return false;
    if(!["address","approximate"].includes(o.location_precision))return false;
    if(o.permit_number!==null || o.permit_issue_date!==null || o.construction_start!==null)return false;
    if(o.source_url!==data.source_url)return false;
  }
  return true;
}
function planningRowLink(td,label,url){
  const target=safeLink(url);
  if(!target)return;
  const a=document.createElement("a");
  a.textContent=label;a.href=target;a.target="_blank";a.rel="noopener noreferrer";
  td.appendChild(a);
}
function renderLenexaPlanning(){
  const tbody=el("lenexa-rows");tbody.replaceChildren();
  if(!lenexaPlanning){
    const row=document.createElement("tr"),empty=cell(row,"Planning snapshot unavailable. See the official City Planning Commission list.","empty");
    empty.colSpan=7;tbody.appendChild(row);
    text("lenexa-count","Planning records unavailable");
    el("export-lenexa").disabled=true;return;
  }
  const q=el("lenexa-search").value.trim().toLowerCase();
  const state=el("lenexa-status").value,cat=el("lenexa-category").value;
  lenexaFiltered=lenexaPlanning.opportunities.filter(function(item){
    if(state && item.application_status!==state)return false;
    if(cat && item.category!==cat)return false;
    return !q || [item.project,item.location,item.proposed_work,item.planning_stage,item.category].some(function(x){return x.toLowerCase().includes(q);});
  });
  const frag=document.createDocumentFragment();
  for(const item of lenexaFiltered){
    const tr=document.createElement("tr");tr.className="planning-row";
    const project=cell(tr,"","planning-name");
    const details=document.createElement("a");details.href=localRecordLink(item,true);details.textContent=item.project;project.appendChild(details);
    const caption=document.createElement("small");caption.className="activity-note";caption.textContent="View full planning details";project.appendChild(caption);
    const loc=cell(tr,item.location,"planning-location");
    if(item.location_precision==="approximate"){
      const small=document.createElement("span");small.className="activity-note";
      small.textContent="Approximate location; not a verified street address";
      loc.appendChild(small);
    }
    cell(tr,item.category);
    cell(tr,item.proposed_work,"planning-detail");
    cell(tr,item.planning_stage,"city");
    cell(tr,item.application_status,"planning-status"+(item.application_status==="On hold"?" hold":""));
    const links=cell(tr,"","planning-links");
    planningRowLink(links,"City planning application list ↗",item.source_url);
    planningRowLink(links,"Search Lenexa permits ↗",LENEXA_PORTAL_URL);
    frag.appendChild(tr);
  }
  if(!lenexaFiltered.length){
    const tr=document.createElement("tr"),td=cell(tr,"No planning applications match these filters.","empty");td.colSpan=7;frag.appendChild(tr);
  }
  tbody.appendChild(frag);
  text("lenexa-count","Published: "+lenexaPlanning.opportunities.length+" planning entries • Matching: "+lenexaFiltered.length+
       " • Shown: "+lenexaFiltered.length+" (excluded from issued-permit totals)");
  el("export-lenexa").disabled=!lenexaFiltered.length;
}
async function loadLenexaPlanning(){
  try{
    const result=await fetch(LENEXA_PLANNING_URL+"?v="+Date.now(),{cache:"no-store"});
    if(!result.ok)throw new Error("Planning snapshot unavailable");
    const d=await result.json();
    if(!validateLenexaPlanning(d))throw new Error("Planning data contract invalid");
    lenexaPlanning=d;
    const review=dateLocal(d.reviewed_on);
    const today=new Date();today.setHours(0,0,0,0);
    const age=review?Math.floor((today-review)/86400000):99999;
    text("lenexa-reviewed","City list reviewed "+d.reviewed_on+" • manually verified"+
         (age>30?" • STALE — recheck official source":" • check current city listing before outreach"));
    const select=el("lenexa-category");select.replaceChildren();
    const first=document.createElement("option");first.value="";first.textContent="All development types";select.appendChild(first);
    for(const name of Array.from(new Set(d.opportunities.map(function(x){return x.category;}))).sort()){
      const option=document.createElement("option");option.value=name;option.textContent=name;select.appendChild(option);
    }
    renderLenexaPlanning();
  }catch(e){
    lenexaPlanning=null;lenexaFiltered=[];
    text("lenexa-reviewed","Manual planning snapshot could not be loaded; verify city source.");
    renderLenexaPlanning();
  }
}
function exportLenexaPlanning(){
  if(!lenexaPlanning||!lenexaFiltered.length)return;
  const fields=[
    ["Review date","_reviewed_on"],["Project","project"],["Location","location"],
    ["Location precision","location_precision"],["Category","category"],
    ["Planning stage","planning_stage"],["Application status at review","application_status"],
    ["Proposed work","proposed_work"],["Source","source_url"],
    ["Permit number (unverified)","permit_number"],["Permit issue date (unverified)","permit_issue_date"]
  ];
  const lines=[fields.map(function(f){return csvEsc(f[0]);}).join(",")];
  for(const item of lenexaFiltered){
    lines.push(fields.map(function(f){return csvEsc(f[1]==="_reviewed_on"?lenexaPlanning.reviewed_on:item[f[1]]);}).join(","));
  }
  const blob=new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"});
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="lenexa-planning-prospects-"+lenexaPlanning.reviewed_on+".csv";
  document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
}

document.addEventListener("DOMContentLoaded",function(){
  geography=PermitGeography.mount({
    countyHost:el("county-filter"), cityHost:el("city-filter"),
    getCounty:row=>row.county, getCity:row=>municipalIssuers.has(row.jurisdiction)?row.jurisdiction:"",
    getState:row=>row.state, onChange:applyFilters,
  });
  for(const id of fields){
    el(id).addEventListener(id==="search"?"input":"change",function(){
      if(id==="state")setGeographyOptions();
      if(id==="viewmode"){
        const siteView=el("viewmode").value==="site";
        el("score").value="0";
        el("sort").value=siteView?"score":"newest";
      }
      applyFilters();
    });
  }
  el("reload").addEventListener("click",load);
  el("show-all-permits").addEventListener("click",showAllPublishedPermits);
  el("export").addEventListener("click",exportCsv);
  el("previous-page").addEventListener("click",function(){pageNumber--;renderTable(filtered);});
  el("next-page").addEventListener("click",function(){pageNumber++;renderTable(filtered);});
  el("page-size").addEventListener("change",function(){pageNumber=1;renderTable(filtered);});
  for(const id of ["lenexa-search","lenexa-status","lenexa-category"]){
    el(id).addEventListener(id==="lenexa-search"?"input":"change",renderLenexaPlanning);
  }
  el("export-lenexa").addEventListener("click",exportLenexaPlanning);
  function openBookmarkedPanel(){
    const id=location.hash.slice(1);
    if(["coverage","source-monitor","about-timing"].includes(id))el(id).open=true;
  }
  window.addEventListener("hashchange",openBookmarkedPanel);
  openBookmarkedPanel();
  load();
  loadLenexaPlanning();
});

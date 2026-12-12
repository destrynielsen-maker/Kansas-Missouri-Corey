'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const helperFile=['docs/record-view.js','public/record-view.js','src/idaho_public_projects/record_view.js'].map(name=>path.join(root,name)).find(name=>fs.existsSync(name));
class Element{
  constructor(tag){this.tagName=tag;this.children=[];this._text='';}
  append(...children){this.children.push(...children);}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
}
const sandbox={URL,URLSearchParams,document:{createElement:tag=>new Element(tag),addEventListener(){}}};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync(helperFile,'utf8'),sandbox);
const api=sandbox.RecordView;
for(const bad of ['javascript:alert(1)','data:text/html,x','https://user:password@example.com/','https://example.com/?AuthToken=private','https://example.com/#?AuthToken=private','https://example.com/?api_key=private','https://example.com/?X-Amz-Signature=private','https://example.com/\nnext'])assert.equal(api.safeUrl(bad),null);
assert.equal(api.safeUrl('https://example.gov/record?id=A%2FB#page=2'),'https://example.gov/record?id=A%2FB#page=2');
assert.equal(api.links([{url:'https://example.gov/report.pdf#page=3',kind:'record'}])[0].label,'Official report');
assert.equal(api.links([{url:'https://example.gov/MapServer/0/query?where=ID%3D1',kind:'record'}])[0].label,'Official source data');
assert.equal(api.links([{url:'https://example.gov/search',kind:'search'}])[0].label,'Agency search');
assert.equal(api.links([{url:'https://example.gov/same'},{url:'https://example.gov/same'}]).length,1);
for(const size of [25,50,100]){
  const ids=Array.from({length:699},(_,i)=>'record-'+i),seen=[];
  for(let page=1;page<=Math.ceil(ids.length/size);page++){
    const window=api.pageWindow(ids.length,size,page);seen.push(...ids.slice(window.start,window.end));
  }
  assert.deepEqual(seen,ids,'Every record must be reachable exactly once, including records after 300');
  const last=api.pageWindow(ids.length,size,1000);assert.equal(last.end,699);assert.equal(last.page,last.pages);
}
const empty=api.pageWindow(0,50,8);assert.equal(empty.start,0);assert.equal(empty.end,0);assert.equal(empty.page,1);
const holder=new Element('dl'),unsafe='<img src=x onerror=alert(1)>',long='Full description '.repeat(100);
api.fields(holder,[['Description',long],['Unsafe text',unsafe],['Zero',0],['False',false],['Missing',null],['Nested',{bidders:[{contractor:unsafe,base_bid:0}],details_url:'https://example.gov/?AuthToken=private'}]]);
assert.ok(holder.textContent.includes(long));assert.ok(holder.textContent.includes(unsafe));assert.ok(holder.textContent.includes('0'));assert.ok(holder.textContent.includes('No'));assert.ok(holder.textContent.includes('Not reported'));
assert.ok(!holder.textContent.includes('AuthToken=private'));
const tags=[];function walk(node){tags.push(node.tagName);for(const child of node.children||[])if(typeof child!=='string')walk(child);}walk(holder);assert.ok(!tags.includes('img'),'Record text must never create HTML elements');
if(fs.existsSync(path.join(root,'docs/app.js'))){
  vm.runInContext(fs.readFileSync(path.join(root,'docs/app.js'),'utf8')+'\nglobalThis.navigation={recordEvidence,localRecordLink};',sandbox);
  const raw='https://example.gov/FeatureServer/0/query?where=Permit%3D%27A%27';
  const record={id:'city:A/B',permit_number:'A/B',permit_url:'https://example.gov/search',link_kind:'search',source_url:raw,source_url_scope:'record'};
  assert.equal(sandbox.navigation.recordEvidence(record)[0].url,raw);
  assert.equal(new URL(sandbox.navigation.localRecordLink(record),'https://dashboard.example/').searchParams.get('id'),record.id);
  record.source_url_scope='dataset';assert.equal(sandbox.navigation.recordEvidence(record)[0].kind,'search');
  const controls={};sandbox.document.getElementById=id=>controls[id]||(controls[id]={value:'',disabled:false});
  vm.runInContext(`
    snapshot={generated_at:'2026-12-12T00:00:00Z',permits:[
      {id:'old',permit_number:'OLD',issued:'2020-01-01',category:'Single-family',score:1},
      {id:'undated',permit_number:'UNDATED',issued:null,category:'Single-family',score:1}
    ]};
    geography={clear(){globalThis.cleared=true;},setRecords(){},matches(){return true;}};
    renderTable=function(){};
    showAllPublishedPermits();
    globalThis.allPublished=filtered.map(row=>row.id);
  `,sandbox);
  assert.deepEqual(Array.from(sandbox.allPublished),['old','undated'],'All published permits must include old and undated records');
  assert.equal(controls.days.value,'0');assert.equal(controls.viewmode.value,'permit');assert.equal(sandbox.cleared,true);
}
console.log('Record safety, full field rendering, provenance labels and pagination: PASS');

assert.ok(!api.publicText('Evidence https://example.com/?AuthToken=private in text').includes('private'));
const credentials=new Element('dl');api.fields(credentials,[['Nested',{auth_token:'private-secret',child:{api_key:'private-secret'}}]]);assert.ok(!credentials.textContent.includes('private-secret'));

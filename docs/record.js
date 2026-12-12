'use strict';
async function showRecord(){
  const get=id=>document.getElementById(id);
  const params=new URLSearchParams(location.search),id=params.get('id'),planning=params.get('view')==='planning';
  if(!id){get('record-status').textContent='Choose a record from the dashboard to see its details.';return;}
  const response=await fetch(planning?'data/lenexa_planning.json':'data/permits.json',{cache:'no-store'});
  if(!response.ok)throw new Error('Record snapshot unavailable');
  const payload=await response.json(),rows=planning?payload.opportunities:payload.permits;
  const record=(rows||[]).find(row=>row.id===id);
  if(!record){get('record-status').textContent='This record is not in the current published snapshot. It may have left the source reporting window; this does not establish a change in permit status.';return;}
  const title=planning?record.project:[record.permit_number,record.address].filter(Boolean).join(' · ');
  get('record-title').textContent=title;get('record-title').hidden=false;
  document.title=title+' · Kansas–Missouri Construction Intelligence';
  get('record-status').textContent=planning?'Planning application · not an issued permit':'Published permit record';
  get('record-context').textContent=planning
    ?'City list reviewed '+payload.reviewed_on+'. '+payload.disclaimer
    :'Snapshot '+payload.generated_at+' · '+payload.window_days+'-day source window. Recorded dates do not establish a construction start. Coverage outside the collected source scope is unknown.';
  const links=planning?[
    {url:record.source_url,kind:'listing',note:'Find this project by its recorded name.'}
  ]:[
    {url:record.link_kind==='record'?record.permit_url:null,kind:'record'},
    {url:record.source_url,kind:record.source_url_scope==='dataset'?'dataset':'data',note:record.source_url_scope==='dataset'?'This source describes the dataset; it is not a single permit page.':'Record-specific official data.'},
    {url:record.link_kind==='search'?record.permit_url:null,kind:'search',note:'Search for permit '+record.permit_number+'. A stable direct portal link was not published.'}
  ];
  RecordView.appendLinks(get('record-evidence'),links);
  const entries=planning?[
    ['Project',record.project],['Location',record.location],['Location precision',record.location_precision],['Proposed work',record.proposed_work],
    ['Category',record.category],['Planning stage',record.planning_stage],['Application status at review',record.application_status],['Source review date',payload.reviewed_on]
  ]:[
    ['Permit number',record.permit_number],['Jurisdiction',record.jurisdiction],['State',record.state],['County',record.county],['Address',record.address],
    ['Full work description',record.project],['Permit type',record.permit_type],['Work class',record.work_class],['Category',record.category],['Reported status',record.status],
    ['Issue date',record.issued],['Application date',record.application_date],['Last inspection date',record.last_inspection_date],['Inspection evidence',record.inspection_evidence],
    ['Expiration date',record.expiration_date],['Finalized date',record.finaled_date],['Verified start date',record.start_date],['Timeline warnings',record.timeline_warnings],
    ['Reported valuation',record.valuation==null?null:new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(record.valuation)],
    ['Units',record.units],['Square feet',record.square_feet],['Opportunity score',record.score],['Stable record ID',record.id]
  ];
  RecordView.fields(get('record-fields'),entries);
  RecordView.fields(get('all-fields'),Object.entries(record).map(([key,value])=>[RecordView.label(key),value]));
  get('all-recorded-fields').hidden=false;
  if(planning){get('back-to-results').href='index.html#lenexa-planning';get('back-to-results').textContent='Back to planning records';}
  else if(record.site_group_id&&record.site_group_basis!=='unverified_address'){
    const related=rows.filter(row=>row.site_group_id===record.site_group_id&&row.id!==record.id);
    get('related-records').hidden=!related.length;
    for(const row of related){const li=document.createElement('li'),link=document.createElement('a');link.href='record.html?'+new URLSearchParams({id:row.id});link.textContent=row.permit_number+' · '+(row.project||row.category||'');li.append(link);get('related-list').append(li);}
  }
}
showRecord().catch(()=>{document.getElementById('record-status').textContent='The published record could not be loaded. Return to the dashboard to try again.';});

const countText=n=>n.toLocaleString('ja-JP')+'字'
const chapterFor=n=>scene(n).chapter||'本編'
function statsFor(n){
 const m=library.drafts[n],x=scene(n)
 return countText(m.count)+'　'+(x.panels.length?x.panels.filter(selected).length+' / '+x.panels.length+' コマ':'ネーム前')
}
function searchText(n){
 return [title(n),chapterFor(n),...entries(scene(n).pins).map(([id,v])=>card(id,v).title)].join(' ').toLowerCase()
}
function draftFilter(input,draw){
 let timer,seq=0,found={}
 function refreshList(){
  const text=input.value.trim().toLowerCase()
  draw(text,found)
 }
 input.oninput=()=>{
  clearTimeout(timer)
  const current=++seq,query=input.value.trim()
  found={};refreshList()
  if(query)timer=setTimeout(run(async()=>{
   const result=await api('search',{query})
   if(current!==seq||!input.isConnected)return
   found=result;refreshList()
  }),180)
 }
 return refreshList
}
let railRefresh,railName=''
function updateRail(){
 if(!s||!library?.drafts)return
 if(!railRefresh)railRefresh=draftFilter($('draftFind'),drawRail)
 if(railName!==s.name){
  railName=s.name
  $('draftFind').value='';$('draftFind').oninput()
  const active=$('draftList').querySelector('[aria-current]')
  if(active)$('draftList').scrollTop=Math.max(0,active.offsetTop-64)
 }else railRefresh()
}
function drawRail(q,found){
 let group='',markup=''
 const main=library.names
 $('draftTotal').textContent='本編 '+main.length+' 場面　'+countText(main.reduce((sum,n)=>sum+library.drafts[n].count,0))
 for(const n of library.names){
  if(q&&!searchText(n).includes(q)&&!found[n])continue
  const heading=chapterFor(n)
  if(group!==heading){group=heading;markup+=html`<h3>${group}</h3>`}
  const x=scene(n),info=library.drafts[n],excerpt=found[n]||info.excerpt||'まだ原稿がありません'
  markup+='<button class="draftItem" data-do="switchDraft" data-id="'+esc(n)+'"'+(n===s.name?' aria-current="page"':'')+'>'+
   html`<b>${x.title}</b><span>${excerpt}</span><small>${statsFor(n)}</small></button>`
 }
 $('draftList').innerHTML=markup||'<p class="subtle">一致する原稿はありません。</p>'
}
function markDraft(){
 if(!library?.drafts||!s)return
 const m=library.drafts[s.name]
 m.count=Array.from(s.draft).length
 m.excerpt=s.draft.trim().replace(/\s+/g,' ').slice(0,96)
 updateRail()
}
function outline(){
 const main=library.names
 work.innerHTML='<div class="bar"><h2>原稿一覧</h2>'+html`<small>本編 ${main.length} 場面　${countText(main.reduce((sum,n)=>sum+library.drafts[n].count,0))}</small>`+
 '<div class="end"></div>'+button('原稿を書き出す','manuscript')+button('＋ 場面を追加','createScene','','primary')+'</div>'+
 '<div class="filters"><input id="find" type="search" placeholder="本文・章・場面・設定を検索" aria-label="原稿を検索"><label><input type="checkbox" id="diffOnly"> 設定に新版あり</label></div><div id="outlineList"></div>'
 const refreshList=draftFilter($('find'),outlineList)
 $('diffOnly').onchange=refreshList;refreshList()
}
function outlineList(q,found){
 let group='',content=''
 library.names.forEach((n,i)=>{
  const x=scene(n),num=updated(x)
  if($('diffOnly').checked&&!num)return
  if(q&&!searchText(n).includes(q)&&!found[n])return
  const chapter=chapterFor(n)
  if(chapter!==group){group=chapter;content+=html`<h3>${chapter}</h3>`}
  const excerpt=found[n]||library.drafts[n].excerpt||'まだ原稿がありません'
  const refs=entries(x.pins).map(([id,v])=>card(id,v).title).join('、')
  const date=new Date(library.drafts[n].stamp).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
  content+='<div class="sceneRow '+(s.name===n?'current':'')+'"><div class="label">'+
  html`<button class="flat openDraft" data-do="open" data-id="${n}"><b>${x.title}</b></button>　<small>${statsFor(n)}　${date}</small>`+
  (num?'<span class="flag">新版 '+num+' 件</span>':'')+html`<div class="snip">${excerpt}</div><small>${refs}</small>`+
  '</div><div class="actions">'+
  (i?button('↑','up',i,'compact'):'')+
  (i<library.names.length-1?button('↓','down',i,'compact'):'')+
  button('複製','duplicate',n,'flat')+button('場面の情報','meta',n)+button('漫画','comic',n)+button('原稿を開く','open',n,'primary')+'</div></div>'
 })
 $('outlineList').innerHTML=content||'<div class="empty">該当する原稿はありません。</div>'
}

function notes(id,base,choose=false){
 const c=base?card(id,base):null,log=db().comments?.[id]||[]
 const items=log.map((n,i)=>({...n,index:i})).reverse()
 const latestReply=items.find(n=>n.base===base&&(n.answer||n.proposal))
 const pending=items.find(n=>n.base===base)
 dialog((c?c.title+'　v'+base+'　｜　指示・コメント':scene(id).title+'　｜　AIに依頼'),
 (choose?pick('依頼の対象','requestScope',[[s.name,'作品全体・原稿　／　'+scene().title],...all().map(k=>[k,card(k,k===id?base:latest(k)).kind+'　／　'+card(k,k===id?base:latest(k)).title])],id):'')+
 field(c?'この資料への指示・質問':'この場面や作品全体について、自由に依頼','commentText','',4)+
 (c?.kind==='人物'&&library.portraitRules?pick('修正する基準画','notePortrait',[['','指示から自動選択'],['face','顔'],['body','全身']],''):'')+
 pick('作画','noteMode',[['auto','必要なときだけ作画する'],['picture',c?'基準画も必ず作る':'絵も必ず作る'],['text','文章だけで回答する']],'auto')+
 '<p class="subtle">AIは作品の作業用コピーを検索・編集できます。必要な資料と基準画をOpenAIに送信し、ChatGPTの利用枠を使います。作画する場合は1枚の候補を返します。'+reviewInfo()+'変更は確認後に反映します。</p>'+
 (pending&&!pending.proposal&&!pending.answer?'<p class="flag">この版に未回答の指示があります。入力欄が空でも送信できます。</p>':'')+
 (latestReply?button('前の回答・修正案を開く','answer',latestReply.index):'')+
 '<details><summary>履歴　'+log.length+' 件</summary>'+items.map(n=>
  '<div class="noteEntry">'+html`<small>${n.base?'v'+n.base+'　':''}${n.stamp.replace('T',' ')}</small><p>${n.text}</p>`+
  (n.answer||n.proposal?button('回答を開く','answer',n.index):'')+
  button('指示を再利用','reuse',n.index,'flat')+'</div>').join('')+'</details>',
 button('コメントだけ保存','saveNote',id)+button('AIに依頼','askAI',id,'primary'))
 sheet.dataset.base=base;sheet.dataset.thread=id
 if(choose)$('requestScope').onchange=e=>{
  const keep=$('commentText').value,target=e.target.value,v=target===s.name?0:latest(target)
  noteOrigin=v?{id:target,version:v,overlay:false}:null
  notes(target,v,true);$('commentText').value=keep;unsaved=!!keep
 }
 $('commentText').maxLength=6000
 $('commentText').placeholder=c?'例　既存の設定資料で寸法を確認して、今の基準画の縮尺も直して。':'例　前の場面と読み比べて、読者が引っかかりそうな台詞を直して。'
 $('commentText').focus()
}
async function sendNote(op,id){
 const base=+sheet.dataset.base,text=val('commentText'),mode=val('noteMode')
 if(op==='askAI')checkTask('note:'+id)
 if(text){
  await commit('comment',{base,text},id)
  $('commentText').value='';unsaved=false
 }
 if(op==='saveNote'){
  if(!text)throw Error('コメントを入力してください。')
  closeSheet()
  if(sheet.open)sheet.querySelector('.foot').prepend('履歴に保存しました。')
  else msg('この資料の履歴に保存しました。')
  return
 }
 const last=notesOf(id,base).at(-1)
 if(!last||last.answer||last.proposal)throw Error('新しい指示を入力するか、履歴から再利用してください。')
 launchFeedback(id,base,mode)
}
function reuseNote(index){
 const note=db().comments[sheet.dataset.thread][index]
 const input=$('commentText')
 input.value=[input.value,note.text].filter(Boolean).join('\n')
 input.focus();unsaved=true;sheet.scrollTop=0
}
function answerText(id,index){
 const item=db().comments[id][index],a=item.answer
 if(!a)return ''
 const source=item.base?card(id,item.base):null
 const original=source?.portraits?.[a.portraitRole]||source?.images[0]
 const pic=(key,title)=>html`<div><small>${title}</small><img class="bigimage" src="${art(key)}" data-do="zoom" data-id="${key}" alt="${title}"></div>`
 return '<div class="reply">'+html`<p>${a.reply}</p>`+
 (a.sources.length?'<details><summary>参照した資料　'+a.sources.length+' 件</summary>'+html`<p class="subtle">${a.sources.join('\n')}</p>`+'</details>':'')+
 (a.image?'<div class="pair">'+(original?pic(original,'元の基準画'):'')+pic(a.image,a.portraitRole?portraitNames[a.portraitRole]+'の修正案':item.base?'新しい基準画':'生成した絵')+'</div>'+
 html`<a href="${art(a.image)}" download="${a.image}">画像を保存</a>`:
 a.draw?button('作画を再試行','retryPicture',index):'')+
 a.files.map((f,i)=>'<details><summary>'+esc(f.name)+(f.applied?'　反映済み':'　変更案')+'</summary>'+html`<pre class="proof">${f.diff}</pre>`+
 (f.applied?'':button('この変更を反映','applyFile',i,'primary'))+'</details>').join('')+'</div>'
}
function openAnswer(id,index){
 if(unsaved&&!confirm('未保存の入力を破棄して回答を開きますか？'))return
 const n=db().comments[id][index],base=n.base
 if(base){
  if(noteOrigin)noteOrigin.version=base
  const before=card(id,base),after=n.proposal.card
  const changed=['title','look','text','aliases','links','images','portraits'].some(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]))
  if(changed){
   cardForm(id,n.proposal,base)
   if(n.answer&&n.answer.scene!==s.name)$('useNew').checked=false
   sheet.querySelector('.inside').insertAdjacentHTML('afterbegin',answerText(id,index))
  }else dialog(before.title+'　｜　回答',answerText(id,index)+'<p class="subtle">資料と基準画に変更はありません。</p>',button('続けて指示','moreNotes',id))
 }else dialog('AIの回答　｜　'+scene(id).title,answerText(id,index),button('続けて依頼','moreNotes',id,'primary'))
 sheet.dataset.base=base;sheet.dataset.thread=id;sheet.dataset.index=index
}
async function applyFile(i){
 const id=sheet.dataset.thread,index=+sheet.dataset.index
 if(unsaved)throw Error('編集中の設定を保存してから、履歴で回答を開いてください。')
 await flush()
 library=await api('apply-file',{id,index,file:i,revision:library.revision})
 const path=library.db.comments[id][index].answer.files[i].name
 if(path==='作品/場面/'+s.name+'/下書き.md'||path==='作品/場面/'+s.name+'/メモ.md'){
  stopFlow();sceneToken++;request++;show(await api('load',{name:s.name}))
 }else await refresh()
 updateRail();openAnswer(id,index)
}
function launchFeedback(id,base,mode,retryIndex=null){
 checkTask('note:'+id)
 const name=base?card(id,base).title+'　v'+base:scene(id).title
 const request=retryIndex===null?api('feedback',{revision:library.revision,id,base,mode,scene:s.name,portraitRole:$('notePortrait')?.value||''}):null
 releaseSheet()
 startFeedback(id,base,name,request,retryIndex)
}
function resumeFeedback(job){
 const id=job.card,base=job.base
 const name=base?card(id,base).title+'　v'+base:scene(id).title
 const request=job.path==='feedback'?api('feedback',{},job):null
 startFeedback(id,base,name,request,job.index,job.path==='illustrate'?job:null)
}
function startFeedback(id,base,name,request,retryIndex,restore=null){
 startTask('note:'+id,name,'AIが資料を確認中…',async t=>{
  const out=request?await request:null
  const index=out?out.index:retryIndex
  t.action=base?'回答・修正案を確認':'回答を確認'
  t.open=async()=>{
   if(base){await showTaskCard(id,base);noteOrigin={id,version:base,overlay:false}}
   openAnswer(id,index)
  }
  if(!restore)await syncAfterTask()
  if(restore||db().comments[id][index].answer.draw){
   t.restoring=!!restore;t.waiting={type:'illustrate',card:id,base,index}
   t.status=base?'設定案を保存 · 基準画を作画中…':'回答を保存 · 作画中…'
   await drawInOrder(t,async()=>{
    await api('illustrate',{id,index},restore,{base})
    await syncAfterTask()
    t.result=base?'設定と基準画の案ができました':'回答と絵ができました'
   })
  }else t.result='回答が届きました'
 })
}
function setRail(visible){
 $('writing').classList.toggle('folded',!visible)
 $('toggleRail').setAttribute('aria-expanded',String(visible))
}
const narrow=matchMedia('(max-width: 1080px)')
setRail(!narrow.matches)
narrow.onchange=()=>setRail(!narrow.matches)
$('toggleRail').onclick=()=>setRail($('writing').classList.contains('folded'))

function inheritOffer(){
 const matches=s.matches.filter(n=>library.names.includes(n))
 if(!matches.length||scene().panels.length)return ''
 return '<div class="welcome"><h2>同じ冒頭の漫画があります</h2><p>コマ・絵・参照設定をコピーして続きから制作できます。原稿と元の漫画は残ります。</p>'+
 matches.map(n=>button(scene(n).title+' の '+scene(n).panels.length+' コマを引き継ぐ','inherit',n)).join('')+'</div>'
}
async function inheritPanels(source){
 if(queue||inFlight||running('plan:'+s.name))throw Error('制作を停止し、処理中の生成が完了してから引き継げます。')
 const out=await api('inherit',{name:s.name,revision:library.revision,version:s.version,source})
 library=out.library
 await refresh()
 if(sheet.open)finish()
 else display()
 msg('コマと参照設定を引き継ぎました。')
}

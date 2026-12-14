let queue=null, inFlight='', flightScene='', flowTimer, flowMessage='', liveKey=''
const jobName={materials:'原稿全体から必要な資料を整理中',reference:'基準画を制作中',extend:'既存コマと続きのつながりを確認中',revise:'変更した段落のネームを再生成中',plan:'ネームと設定を生成中',review:'変更箇所の更新案を作成中',draw:'設定画・漫画を作画中'}
let showRough=false,liveScene='',pane='comic'
function visiblePanel(){
 const box=pane==='comic'?$('live'):$('panelTools')
 if(!box.clientHeight)return
 const y=box.getBoundingClientRect().top+box.clientHeight*0.35
 const item=[...box.querySelectorAll(pane==='comic'?'.beat[data-id]':'.strip')].find(el=>el.getBoundingClientRect().bottom>y)
 return item?.dataset.id??item?.dataset.index
}
function setPane(next){
 const index=next!==pane?visiblePanel():undefined
 pane=next
 $('editingTools').hidden=next!=='edit'
 $('panelTools').hidden=next!=='panels'
 $('live').hidden=$('liveFoot').hidden=next!=='comic'
 for(const [id,mode] of [['seeComic','comic'],['seePanels','panels'],['seeEdit','edit']]){
  $(id).classList.toggle('active',mode===next)
  $(id).setAttribute('aria-pressed',String(mode===next))
 }
 if(next==='panels'&&s&&library)panels()
 if(index!==undefined&&next!=='edit'){
  const box=next==='comic'?$('live'):$('panelTools')
  const target=box.querySelector(next==='comic'?'.beat[data-id="'+index+'"]':'.strip[data-index="'+index+'"]')
  if(target){
   const head=next==='comic'?0:box.querySelector('.panelActions').offsetHeight
   box.scrollTop+=target.getBoundingClientRect().top-box.getBoundingClientRect().top-head
  }
 }
}
function toggleEdit(show){setPane(show?'edit':'comic')}
$('seeComic').onclick=()=>setPane('comic')
$('seePanels').onclick=()=>setPane('panels')
$('seeEdit').onclick=()=>setPane('edit')
$('sceneTools').onclick=()=>{
 $('sceneExtra').hidden=!$('sceneExtra').hidden
 $('sceneTools').setAttribute('aria-expanded',String(!$('sceneExtra').hidden))
}
function focusView(mode){
 $('desk').dataset.view=mode
 for(const b of $('focusViews').querySelectorAll('button')){
  b.classList.toggle('active',b.dataset.view===mode)
  b.setAttribute('aria-pressed',String(b.dataset.view===mode))
 }
}
function maximize(on){
 document.body.classList.toggle('focused',on)
 $('maximize').setAttribute('aria-pressed',String(on))
 $('maximize').title=on?'元の表示に戻す（Esc）':'作業領域を最大化'
 $('maximize').querySelector('span').textContent=on?'元に戻す':'最大化'
 focusView('both')
 if(on)window.scrollTo(0,0)
}
$('maximize').onclick=()=>maximize(!document.body.classList.contains('focused'))
$('focusViews').onclick=e=>{
 const mode=e.target.closest('button')?.dataset.view
 if(mode){
  focusView(mode)
  if(mode==='comic')setPane('comic')
  if(mode==='draft')draft.focus({preventScroll:true})
 }
}
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.defaultPrevented)return
 if(['Enter',' '].includes(e.key)&&e.target.matches('.beat[data-do]')){
  e.preventDefault()
  e.target.click()
  return
 }
 if(document.querySelector('dialog[open]'))return
 if(e.key==='Escape'&&document.body.classList.contains('focused'))maximize(false)
})
function reviewBar(){
 const t=s.progress
 if(!t.edit)return ''
 if(t.edit.insertions)return '<div class="revisionBar actions"><span class="flag">外した箇所</span>'+
  esc(affectedText(t.edit))+'<div class="end"></div>'+button(t.ready?'補足案を確認':'再検討を確認','compare')+'</div>'
 return '<div class="revisionBar actions"><span class="flag">変更 '+t.edits+' 区間</span>'+
 esc(affectedText(t.edit))+'<div class="end"></div>'+button(t.ready?'更新案を比較':'変更を確認','compare')+'</div>'
}
function affectedText(g){
 if(g.insertions)return '原稿 '+(g.offset+1)+' 段落目からのつながり'
 return g.affected.length?'コマ '+g.affected.map(i=>i+1).join('・'):'途中に原稿を追加'
}
function renderFlow(force=false){
 if(!s||!library)return
 updateRail()
 const t=s.progress,x=scene(),done=x.panels.filter(selected).length
 const bar=$('production')
 const stale=(queue?.state.progress??t).outdated||[]
 const pending=stale.length?'更新待ち '+stale.length+'コマ':''
 const prep=queue?.state.materials??s.materials
 const preparing=queue?.prepare&&(!prep.scanned||prep.pending.length)
 const counts=!queue&&!inFlight&&!flowMessage&&prep?.scanned?'この場面の資料 '+prep.items.length+' 件　基準画待ち '+(prep.pendingCount??prep.pending.length)+' 枚':preparing?(prep.scanned?'必要な資料 '+prep.items.length+' 件　基準画待ち '+(prep.pendingCount??prep.pending.length)+' 枚':'本編の制作前に資料を準備します'):queue?'作画済み '+done+' / '+x.panels.length+' コマ　未処理の原稿 '+(queue.state.progress.tail?.count||0)+' 段落':''
 const main=mainOnly(queue?.level??preferences.comic.level)
 const revision=queue?.plans&&queue.images?queue.state.progress.revisionPanel:null
 const job=inFlight==='draw'&&revision!=null?'変更を反映中　コマ '+(revision+1):main&&inFlight==='draw'?'本編を作画中':main&&queue&&inFlight==='plan'?'ネームを作成中':jobName[inFlight]
 const label=inFlight?flightScene+'　'+job+(queue?'…':'… この1件で終了'):queue?
   (sheet.open?'編集が終わるまで待機':'漫画制作中'):''
 bar.hidden=!(label||flowMessage||prep?.scanned||pending)
 bar.innerHTML=(label?'<span class="light"></span><b>'+esc(label)+'</b>':'')+html`<small>${counts}</small>`+(pending?html`<small class="flag">${pending}</small>`:'')+html`<span>${flowMessage}</span>`+
   (queue?button('停止','stopFlow','','end'):prep?.scanned&&!inFlight?button('資料を確認','materialList','','end'):'')
 $('nextPlan').disabled=!!queue||!!inFlight||!t.tail||!!t.edit
 updateRunButtons()
 $('scenes').disabled=$('create').disabled=switching
 const key=JSON.stringify([s.name,library.revision,t.affected,t.tail?.count,t.edits,t.ready,s.matches,!!inFlight,!!queue,showRough])
 if(!force&&liveKey===key)return
 liveKey=key
 const live=$('live'),tools=$('panelTools')
 if(liveScene!==s.name){
  liveScene=s.name;showRough=false
  live.scrollTop=tools.scrollTop=0
 }
 if(pane==='panels')panels()
 const hasRough=x.panels.length>done
 const markup=x.panels.length?comicBlock([s.name],!!done&&!showRough,'inline'):inheritOffer()||
  '<div class="welcome"><h2>この場面はまだネームがありません</h2><p>原稿から、ここに漫画を作れます。</p>'+
  button('漫画制作の設定','comicSettings')+(range('book').some(n=>scene(n).panels.some(selected))?button('作画済みの本編を読む','quickRead','','flat'):'')+'</div>'
 if(live.markup!==markup){
  const top=live.scrollTop
  live.innerHTML=markup;live.markup=markup
  live.scrollTop=top
 }
 $('liveFoot').innerHTML=(hasRough?'<small>'+done+' / '+x.panels.length+' コマ</small>':'')+
  (done&&hasRough?button(showRough?'作画済みだけ':'ネームも表示','toggleRough','','flat'):'')+
  (t.missing.length&&!queue&&!inFlight?button('次の1枚','oneDraw','','flat'):'')+
  (t.edit?button(t.ready?'更新案を比較':t.edit.insertions?'外した箇所を確認':'変更 '+t.edits+' 区間','compare','','end'):'')
}
function materialList(){
 const prep=s.materials
 if(!prep?.scanned)throw Error('原稿が変更されました。資料をもう一度準備してください。')
 const pins=Object.fromEntries(prep.items.map(k=>[k,scene().pins[k]]))
 dialog('この場面の資料　'+prep.items.length+' 件',html`<b>${title()}</b>`+
  '<p>資料を選ぶと設定と基準画を確認できます。</p><div class="actions">'+(chips(pins)||'追加で必要な資料はありません。')+'</div>'+
  (prep.pending.length?html`<p>基準画待ち　${prep.pendingCount??prep.pending.length} 枚</p>`:'<p>資料の準備が完了しました。</p>'),
  button('漫画制作の設定','comicSettings','','primary'))
}
const comicLevels=[
 ['full','資料を先に準備 → ネーム・本編の作画まで'],
 ['prepare','設定と基準画だけを準備'],
 ['main','本編のみ（原稿からネーム・作画）'],
 ['panels','本編の作画だけ（既存ネーム）'],
 ['all','原稿を区切ってネーム・設定・作画を順に制作'],
 ['script','ネームと設定だけ'],['art','作画待ちの設定画とコマだけ']]
const proseScopes=[['changed','新規・変更段落'],['all','この場面の全文'],['selection','選択範囲にかかる段落']]
function labelRuns(){
 const {prose,comic}=preferences
 const label=prose.style==='expand'?'推敲・補筆':'推敲'
 const levels={full:'漫画制作',all:'漫画制作',prepare:'資料準備',script:'ネーム制作',art:'作画',main:'本編制作',panels:'本編作画'}
 $('fill').querySelector('span').textContent=label
 $('fill').title=label+'　'+new Map(proseScopes).get(prose.scope)+'（⌘↵）'
 $('startFlow').querySelector('span').textContent=levels[comic.level]
 $('startFlow').title=new Map(comicLevels).get(comic.level)+'（⇧⌘↵）'
}
function updateRunButtons(){
 const locked=!s||starting||busy||switching
 $('fill').disabled=$('read').disabled=locked||!!inFlight&&inFlight!=='draw'||!draft.value.trim()
 $('startFlow').disabled=locked||!!queue||!!inFlight
}
function proseSettings(){
 const {scope,style}=preferences.prose
 dialog('推敲・補筆の設定',pick('対象','scopeProse',proseScopes,scope)+
  pick('文章の整え方','styleProse',[['expand','推敲・補筆　必要な描写やつながりを補う'],['polish','推敲のみ　表現やリズムを整える']],style)+
  '<p>⌘↵ で一度だけ実行します。提案を押した段落だけ原稿に取り込めます。漫画の制作は始まりません。</p>'+
  '<p class="subtle">選んだ段落以外も前後関係のため原稿全体・メモ・参照設定・前回案をOpenAIに送信します。保存だけでは利用枠を消費しません。</p>',
  button('設定を保存','saveSettings','prose','primary'))
}
function reviewInfo(){
 return 'AI が毎回画像を確認し、不採用なら理由を反映して再作画します。合格か手動停止まで同じ絵を描き直します。作画と審査のたびにChatGPTの利用枠を消費します。'
}
class DrawingStopped extends Error{}
let artRun=null
function watchArt(artId,batch){
 const box=$('artProgress'),label=$('artStage'),stop=$('stopArt')
 const job={artId,batch,stopping:false}
 artRun=job
 box.hidden=false;label.textContent='作画の準備中…';stop.disabled=false
 let timer
 async function check(){
  const {message}=await post(job.stopping?'art-stop':'art-status',{artId})
  if(artRun!==job)return
  if(!job.stopping&&message)label.textContent=message
  if(!job.stopping||!message)timer=setTimeout(run(check),2000)
 }
 timer=setTimeout(run(check),800)
 return ()=>{
  clearTimeout(timer)
  if(artRun===job){artRun=null;box.hidden=true;label.textContent=''}
 }
}
async function stopDrawing(){
 const job=artRun
 if(!job||job.stopping)return
 job.stopping=true
 $('stopArt').disabled=true
 $('artStage').textContent='停止中　処理中のAIの応答を待っています。'
 try{
  await post('art-stop',{artId:job.artId})
 }catch(e){
  if(artRun===job){job.stopping=false;$('stopArt').disabled=false}
  throw e
 }
}
$('stopArt').onclick=run(()=>{
 if(artRun?.batch)stopFlow('漫画制作を停止中です。')
 else return stopDrawing()
})
const resumeKey='studio-resume-'+sessionKey
let restoringSession=true
window.onpagehide=()=>{
 if(restoringSession)return
 const waiting=artQueue.map(item=>item.task.waiting).filter(Boolean)
 if(activeArt?.waiting&&!activeArt.restoring&&!activeArt.submitted)waiting.unshift(activeArt.waiting)
 if(queue||activeJobs.size||waiting.length){
  sessionStorage.setItem(resumeKey,JSON.stringify({name:s.name,queue,active:[...activeJobs.values()],waiting}))
 }else sessionStorage.removeItem(resumeKey)
}
async function restoreSession(){
 const previous=sessionStorage.getItem(resumeKey)
 const saved=previous&&performance.getEntriesByType('navigation')[0]?.type==='reload'?JSON.parse(previous):null
 await change('load',{name:saved?.name||''})
 sessionStorage.removeItem(resumeKey)
 restoringSession=false
 if(!saved)return
 queue=saved.queue
 if(queue)refreshBatchArt()
 for(const job of saved.active){
  if(job.flow)executeJob(job.mode,job).catch(error)
  else if(job.path==='produce'&&job.mode==='redraw')startRedraw(job.name,job.index,null,'',job)
  else if(job.path==='produce')startOne(job.name,job.panelOnly,job)
  else if(job.path==='draw'&&job.mode==='panel')paintPanel(job.paint,job)
  else if(job.path==='draw')paintDesign(job.design,job)
  else if(job.path==='plan')startPlan(job.name,api('plan',{},job))
  else if(job.path==='feedback'||job.path==='illustrate')resumeFeedback(job)
  else startTask('prose',scene(job.name).title,'原稿を確認中…',async t=>{
   const result=await api(job.path,{},job)
   if(result.stale)throw Error('生成中に原稿が変わりました。')
   await syncAfterTask()
   if(job.mode==='reader'){
    t.action='感想を見る'
    t.open=()=>modal('初読の感想',[result.expect,result.pause,result.person].join('\n\n'))
    t.result='初読の感想が届きました。'
   }else t.result='推敲案を保存しました。'
  })
 }
 for(const w of saved.waiting){
  if(w.type==='paint')paintPanel(w)
  if(w.type==='redraw')startRedraw(w.name,w.i,w.p,w.note)
  if(w.type==='one')startOne(w.name,w.panelOnly)
  if(w.type==='design')paintDesign(w)
  if(w.type==='illustrate')resumeFeedback(w)
 }
 renderFlow(true);wake()
}
function usageText(){
 const usage=library.astraUsage
 if(!usage)return 'この起動後のキャッシュ利用記録はまだありません。'
 return '直近のAI処理（'+usage.kind+'）　キャッシュ済み入力　'+
  (Number.isInteger(usage.cached)?usage.cached.toLocaleString('ja-JP')+' トークン':'計測情報なし')
}
function comicSettings(){
 const {level,edits}=preferences.comic
 dialog('漫画制作の設定',pick('一度の実行で進める範囲','level',comicLevels,level)+
  '<p class="subtle" id="levelInfo"></p><div id="editOptions">'+
  pick('原稿の追記・修正','editMode',[['adaptive','既存コマも見直し、修正段落は再生成'],['review','追記は追加のみ、修正は比較して反映']],edits)+
  '<p class="subtle">見直す場合、修正段落のコマを作り直し、追記でつながりに問題が生じた箇所を調整します。元の絵はコマ編集から確認できます。</p></div>'+
  '<p>⇧⌘↵ で選んだ範囲を一度実行します。追加の入力や推敲案の取り込みでは開始しません。</p>'+
  '<details><summary>送信内容と停止のタイミング</summary>資料準備はこの場面の原稿全体と資料庫の設定文・外見、制作は対象の原稿と前後・参照設定、追記の見直しは同じ場面の既存ネームと対応する原稿を使います。場面メモと直前の場面の末尾も参照します。本編の作画と審査では対応する原稿、前後のネームと採用中の絵（前の場面を含む直前3コマと同じ場面の後ろ2コマまで。直前が未作画なら最後に採用した絵も参照）、画風見本、任意の補足、共通の画風、関連設定、基準画とコマ専用の追加画像を送ります。ネームを含む本編制作で再作画するときは、最新の場面本文と修正差分、対象の旧画、前後のコマを読み、再度ネームを設計します。「停止」で次の作画を止めます。処理中のAIの応答を待ち、停止した案は採用しません。</details>'+
  '<p class="subtle">新しい人物の基準画は顔と全身の2枚です。'+reviewInfo()+' 設定を保存するだけでは制作を開始しません。</p>'+html`<small class="subtle">${usageText()}</small>`,
  button('設定を保存','saveSettings','comic','primary'))
 const descriptions={
  prepare:'この場面を最後まで読み、既存資料を再利用し、不足する設定と基準画を作ります。ネームと本編のコマは作りません。',
  full:'原稿全体の資料と基準画がそろってから、ネームと本編の作画に進みます。追記・修正時も先に資料を確認します。',
  all:'原稿を区切り、設定と本編を順に作ります。場面の枚数制限はありません。',
  script:'画像は生成しません。再作画の対象は作画待ちになります。',
  art:'原稿の追記や修正は処理せず、必要な設定画と作画待ちのコマを順に生成します。',
  main:'選択済みの資料で、原稿の変更と、作画後に見出し・補足・画風・参照を変更したコマを本文の順に反映します。固定画を維持し、未作画と続きに進みます。設定や基準画は生成しません。必要な基準画が欠けているコマで停止します。',
  panels:'既存ネームの未作画・再作画待ちのコマだけを順に描きます。原稿の変更箇所は保留し、ネーム・設定・基準画は変更しません。必要な基準画が欠けているコマで停止します。'
 }
 $('level').onchange=()=>{
  const level=val('level')
  $('editOptions').hidden=['prepare','art','panels'].includes(level)
  $('levelInfo').textContent=descriptions[level]
 }
 $('level').onchange()
}
async function saveSettings(kind){
 const value=kind==='comic'?{level:val('level'),edits:val('editMode')}:{scope:val('scopeProse'),style:val('styleProse')}
 preferences=await api('settings',{kind,value})
 labelRuns()
 unsaved=false;sheet.close()
 msg((kind==='comic'?'漫画制作':'推敲・補筆')+'の設定を保存しました。')
}
function beginFlow(){
 const {level,edits}=preferences.comic
 const plans=!['art','panels','prepare'].includes(level)
 if((plans||level==='prepare')&&!s.draft.trim())throw Error('漫画にする原稿を入力してください。')
 const {draft,memo,prev,progress,materials}=s
 queue={level,drawn:0,prepare:['prepare','full'].includes(level),only:level==='prepare',adaptive:edits==='adaptive',
        plans,images:level!=='script',name:s.name,batch:{draft,memo,prev},state:{progress,materials}}
 flowMessage=''
 if($('desk').dataset.view==='draft')focusView('both')
 toggleEdit(false);renderFlow();wake()
}
function wake(){
 clearTimeout(flowTimer)
 if(queue&&!inFlight)flowTimer=setTimeout(run(pump),80)
}
function stopFlow(message=''){
 if(artRun?.batch)run(stopDrawing)()
 queue=null;clearTimeout(flowTimer);flowMessage=message
 renderFlow()
}
function mainOnly(level){
 return level==='main'||level==='panels'
}
function oneJob(op){
 if(queue||inFlight)throw Error('漫画制作を停止してから実行できます。')
 const mode=op==='oneDraw'?'draw':op==='revise'?'review':'extend'
 const panelOnly=mode==='draw'&&mainOnly(preferences.comic.level)
 const text=panelOnly?'次の本編コマを1枚作画します。対応する原稿、前後のコマ、画風見本、任意の補足、共通の画風、参照設定と基準画、コマ専用の追加画像を使います。設定画は作りません。':mode==='extend'?'現在の場面の既存ネームと対応する原稿、前後の原稿、メモ、参照設定を使います。追記に合わせて必要なコマだけ調整し、続きのネームと設定を作ります。変更した絵は再作画待ちになります。':mode==='draw'?'次の設定画またはコマを1枚作画します。作画指示と画風、参照設定と基準画を使い、本編では対応する原稿、前後のコマと画風見本、コマ専用の追加画像も送ります。':'原稿の対象区間と前後、メモ、直前の構図、参照設定と名前が一致した資料を使い、ネームと設定を作ります。'
 if(busy)throw Error('推敲が終わってから制作できます。')
 const message=mode==='review'&&s.progress.edit?.insertions?
  '外した箇所の原稿・メモ・参照設定と前後のコマの絵を確認し、必要な追加コマだけを提案します。作画はしません。':text
 if(!confirm(message+'\nCodex経由でOpenAIに送信し、利用枠を消費します。'+(mode==='draw'?'\n'+reviewInfo():'')))return
 sheet.close();flowMessage='';toggleEdit(false)
 if(mode!=='draw'){run(()=>executeJob(mode))();return}
 startOne(s.name,panelOnly)
}
function startOne(name,panelOnly,restore=null){
 const mode='draw'
 startTask('draw',scene(name).title+'　次の1枚','作画中…',async t=>{
  const state=restore?s:await artState(name)
  if(!restore&&!state.progress.missing.length){t.result='作画待ちのコマがありません。';return}
  const result=await api('produce',{mode,name,level:panelOnly?'panels':undefined,version:state.version,revision:library.revision},restore,{panelOnly})
  if(result.detached){
   separateImage(t,result.detached)
   t.result='対象が変わったため、絵を別に残しました。'
  }else{
   t.open=()=>go('panels',name);t.action='漫画を開く'
  }
  await syncAfterTask()
 },{restoring:!!restore,waiting:{type:'one',name,panelOnly}})
}
async function pump(){
 if(!queue||inFlight)return
 if(s.name!==queue.name){stopFlow();return}
 if(processing||busy||running('draw')||switching||saving||composing||dirty()||document.querySelector('dialog[open]:not(#reader)')){
  flowTimer=setTimeout(run(pump),350);return
 }
 const {batch,state}=queue
 if(!s.draft.startsWith(batch.draft)||s.memo!==batch.memo||s.prev!==batch.prev){
  stopFlow('制作対象の原稿かメモが変わったため停止しました。');return
 }
 const {edit,ready,tail,missing}=state.progress,prep=state.materials
 let mode=''
 if(queue.prepare&&!prep.scanned)mode='materials'
 else if(queue.prepare&&prep.pending.length)mode='reference'
 else if(queue.only){
  stopFlow('資料 '+prep.items.length+' 件の準備が完了しました。');return
 }
 else if(queue.plans&&queue.images&&state.progress.revisionPanel!=null)mode='draw'
 else if(queue.plans&&edit&&queue.adaptive)mode='revise'
 else if(queue.plans&&edit&&!ready)mode='review'
 else if(queue.plans&&edit){stopFlow('変更箇所の更新案を比較できます。');return}
 else if(queue.images&&missing.length)mode='draw'
 else if(queue.plans&&tail)mode=queue.adaptive?'extend':'plan'
 if(mode){await executeJob(mode);return}
 if(queue.level==='panels'){
  const remaining=edit||tail?' 未反映の原稿を進めるには「本編のみ（原稿からネーム・作画）」を選んでください。':''
  stopFlow((queue.drawn?'本編を'+queue.drawn+'コマ作画しました。':'本編の作画待ちはありません。')+remaining);return
 }
 const done=!queue.plans?'作画待ちのコマが完了しました。':missing.length?'ネーム完了 · 作画待ち '+missing.length+' コマ':'指定した範囲の制作が完了しました。'
 stopFlow(done+(s.draft!==batch.draft?'　実行後の追記は次回に回しました。':''))
}
async function executeJob(mode,restore=null){
 if(busy)throw Error('推敲が終わってから制作できます。')
 const name=s.name,origin=scene(name).title,runQueue=queue
 inFlight=mode;flightScene=origin;flowMessage='';renderFlow()
 try{
  if(!restore)await flush()
  if(s.name!==name||switching||queue!==runQueue)return
  const requireMaterials=!!queue?.prepare&&!['materials','reference'].includes(mode)
  const level=runQueue?.level??(mode==='draw'&&mainOnly(preferences.comic.level)?'panels':undefined)
  const result=await api('produce',{mode,level,name,version:s.version,revision:library.revision,requireMaterials,batch:runQueue?.batch},restore,{flow:true})
  if(result.stale){stopFlow('生成中に原稿が変わったため停止しました。前の結果は反映していません。');await syncAfterTask();return}
  if(result.detached){
   startTask('detached',origin,'',async t=>{
    separateImage(t,result.detached);t.result='対象が変わったため、絵を別に残しました。'
   })
   stopFlow('対象が変わったため漫画制作を停止しました。');return
  }
  if(runQueue&&runQueue===queue){
   queue.state=result.batch
   if(queue.level==='panels'&&mode==='draw')queue.drawn++
  }
  await syncAfterTask()
  if(runQueue&&runQueue!==queue)return
  if(runQueue&&mode==='review'){stopFlow('変更箇所の更新案を比較できます。');return}
  if(s.name!==name){flowMessage=origin+' の制作結果を保存しました。';return}
  flowMessage=mode==='materials'?'必要な設定を保存しました。':mode==='reference'?'基準画を保存しました。':
   ['extend','revise'].includes(mode)?'ネームを更新しました。':mode==='review'?'原稿の変更に対する更新案ができました。':mode==='plan'?'ネームと設定を保存しました。':'作画を保存しました。'
 }catch(e){
  stopFlow('制作を停止しました。'+e.message)
 }finally{
  inFlight='';nextArt();renderFlow();wake()
 }
}
function compare(){
 const x=scene(),g=s.progress.edit,r=x.review
 if(!g)throw Error('変更の対象がありません。')
 const list=(items,original=false)=>items.map((p,i)=>'<div class="proof">'+
  (original?keepImageControl(p,g.affected[i]):p.keepImage?'<small>固定した絵を維持</small>':'')+(selected(p)?html`<div class="frame ${p.cut}"><img src="${art(selected(p).image)}" alt="現在の絵"></div>`:'')+esc(p.direction)+(p.caption?html`<p>${p.caption}</p>`:'')+'</div>').join('')
 if(g.insertions){
  const pending=x.track[g.first].recheck
  const proposal=s.progress.ready?(r.panels.length?r.panels.map((p,i)=>
   html`<h3>${r.positions[i]?'コマ '+r.positions[i]+' の後':'冒頭'}に追加</h3>`+list([p])).join(''):'<p>今の流れで伝わるため、コマの追加はありません。</p>'):
   '<p>次のネーム制作で、前後の絵と原稿から補う必要があるかを判断します。残ったコマは変更しません。</p>'
  dialog(affectedText(g),html`<p>${g.lines.join('\n')}</p>`+
   '<details><summary>外したコマの作画指示</summary>'+pending.map(p=>html`<p>${p.direction}</p>`).join('')+'</details>'+proposal,
   button('外したままにする','retain')+(!queue?button(s.progress.ready?'再検討する':'補足案を確認する…','revise'):'')+
   (s.progress.ready&&r.panels.length?button('追加を反映','replace','','primary'):''))
  sheet.dataset.gap=g.key
  return
 }
 const old=x.track.slice(g.first,g.end).flatMap(v=>v.lines)
 dialog(affectedText(g),'<div class="pair"><div><h3>元の原稿</h3>'+html`<p class="subtle">${old.join('\n')||'（挿入）'}</p>`+list(g.affected.map(i=>x.panels[i]),true)+'</div><div><h3>今の原稿</h3>'+html`<p class="subtle">${g.lines.join('\n')||'（削除）'}</p>`+(s.progress.ready?list(r.panels)+html`<small>${Object.values(r.cards).map(c=>c.title).join('、')}</small>`:'')+'</div></div><p>反映すると該当区間だけネームを変更します。固定した絵は再作画せず、台詞や余白のみ調整します。原稿を削除した場合も固定した絵は残ります。ほかの変更分は作画待ちに戻ります。</p>',
 button('今のコマを維持','retain')+(!queue?button(s.progress.ready?'作り直す':'更新案を生成','revise'):'')+(s.progress.ready?button(g.lines.length?'更新案を反映':'原稿の削除を反映','replace','','primary'):''))
 sheet.dataset.gap=g.key
}
async function decide(op){
 const result=await api('resolve',{name:s.name,key:sheet.dataset.gap,version:s.version,revision:library.revision,choice:op==='replace'?'apply':'keep'})
 library=result.library
 await refresh();finish();wake()
}
function historyPanels(){
 dialog('差し替え前のコマ',scene().retired.slice().reverse().map(batch=>batch.map(p=>gallery(p.takes.map(t=>t.image),false)+html`<p>${p.direction}</p><p>${p.caption}</p>`).join('')).join('<hr>'))
}
async function focusSource(i,{scene:name=s.name,source}){
 const reader=$('reader')
 if(reader.open)reader.close()
 if(page!=='write'||name!==s.name)await go('write',name)
 const p=scene().panels[i]
 if(!p?.source||source&&p.source!==source)throw Error('コマの構成が変わりました。最新の試し読みで選び直してください。')
 const bounds=s.progress.ranges[p.source]
 if(!bounds)throw Error('原稿の対応が変わりました。新しい執筆室を開いてください。')
 if($('desk').dataset.view==='comic')focusView('both')
 const [start,end]=bounds
 const mirror=draft.cloneNode()
 mirror.removeAttribute('id')
 mirror.removeAttribute('placeholder')
 mirror.style.cssText='position:fixed;left:-200vw;top:0;height:0;min-height:0;visibility:hidden;overflow:hidden;width:'+draft.clientWidth+'px;padding:'+getComputedStyle(draft).padding
 mirror.value=draft.value.slice(0,start)
 document.body.append(mirror)
 const top=mirror.scrollHeight-parseFloat(getComputedStyle(mirror).paddingBottom)-parseFloat(getComputedStyle(mirror).lineHeight)
 mirror.remove()
 draft.focus({preventScroll:true});draft.setSelectionRange(start,end)
 draft.scrollTop=Math.max(0,top-draft.clientHeight/3)
 draft.scrollIntoView({block:'nearest'})
 if(start===end)msg('元の段落は削除されています。削除位置に移動しました。')
}
function reading(){
 const list=range('book'),count=list.reduce((n,k)=>n+scene(k).panels.length,0)
 work.innerHTML='<div class="bar"><h2>通読</h2><small>全編 '+count+' コマ</small></div><div class="paper"><div class="actions">'+
 pick('読む範囲','scope',[['one','現在の場面'],['chapter','同じ章の全場面'],['book','全編']],count?'book':'one')+
 button('縦読みで開く','readingNow','','primary')+button('HTMLに書き出す','export')+
 '</div><p class="subtle">作画前の指示は試し読みにだけ表示します。</p></div>'+
 library.names.filter(n=>scene(n).panels.length).map(n=>'<div class="sceneRow">'+html`<div class="label">${title(n)}</div><small>${scene(n).panels.filter(selected).length} / ${scene(n).panels.length} コマ</small>`+button('試し読み','readScene',n)+button('漫画へ','comic',n)+'</div>').join('')

}

const notesOf=(id,base)=>(db().comments?.[id]||[]).filter(note=>note.base===base)
function comparison(before,after){
 const fields=[['title','名前'],['aliases','別名'],['look','外見'],['text','設定'],['links','関係']]
 const show=(c,k)=>k==='links'?entries(c.links).map(([id,l])=>card(id).title+'　'+l).join('\n'):c[k]
 return '<div class="compare">'+(fields.filter(([k])=>show(before,k)!==show(after,k)).map(([k,label])=>
  html`<h3>${label}</h3><div class="pair"><div><small>元の資料</small><p>${show(before,k)||'（空欄）'}</p></div><div><small>AIの修正案</small><p>${show(after,k)||'（空欄）'}</p></div></div>`).join('')||'文章の変更はありません。')+'</div>'
}

// 生成開始時の対象を保持し、完了しても現在の編集画面を奪わない。
const tasks=new Map()
let taskId=0
const running=key=>[...tasks.values()].some(t=>!t.done&&(t.key===key||key==='draw'&&t.drawing))
const pendingWork=()=>[...tasks.values()].some(t=>!t.done||t.draft)
function checkTask(key){
 if(running(key))throw Error('この対象は生成中です。完了後にもう一度お試しください。')
}

// 先の絵を保存してから次の依頼に渡す。一括制作の実行中は、その1件の完了を待つ。
const artQueue=[]
let activeArt=null
function nextArt(){
 if(activeArt||inFlight||!artQueue.length)return
 const {task,resolve}=artQueue.shift()
 activeArt=task
 resolve(true)
}
function cancelArt(id){
 const index=artQueue.findIndex(item=>item.task.id===id)
 if(index<0)return
 const [{task,resolve}]=artQueue.splice(index,1)
 task.result='作画の待機を取り消しました。'
 resolve(false)
}
function refreshBatchArt(){
 if(!queue||queue.name!==s.name)return
 // 追記は次回に残し、今回の作画対象だけを更新する。
 const {missing,revisionPanel,ready,outdated}=s.progress
 Object.assign(queue.state.progress,{missing,revisionPanel,ready,outdated})
 if(s.draft===queue.batch.draft)queue.state.materials=s.materials
}
async function artState(name){
 return s.name===name?s:api('load',{name})
}
async function drawInOrder(t,work){
 t.drawing=true
 const start=await new Promise(resolve=>{
  artQueue.push({task:t,resolve})
  nextArt()
  taskBar()
 })
 if(!start)return
 try{
  taskBar()
  if(!t.restoring)await syncAfterTask()
  await work(t)
  refreshBatchArt()
 }finally{
  activeArt=null
  nextArt()
 }
}
function taskBar(){
 const waiting=new Map(artQueue.map(({task},i)=>[task,i+1]))
 const rank=t=>t.done?Infinity:waiting.get(t)||0
 $('jobs').innerHTML=[...tasks.values()].sort((a,b)=>rank(a)-rank(b)).map(t=>
  '<div class="job actions'+(waiting.has(t)?' waiting':'')+'" role="status">'+(!t.done&&!waiting.has(t)?'<span class="light"></span>':'')+
  html`<b>${t.title}</b><span class="${t.error?'failed':''}">${t.error||(t.done?t.result:waiting.has(t)?'作画待ち '+waiting.get(t)+' 番目':t.status)}</span>`+
  (waiting.has(t)?button('待機を取り消す','cancelArt',t.id,'end flat'):'')+
  (t.done&&t.open?button(t.action,'taskOpen',t.id,'end'):'')+
  (t.done?button('閉じる','taskHide',t.id,'flat'):'')+'</div>').join('')
}
function startTask(key,title,status,work,options={}){
 const t={id:String(++taskId),key,title,status,done:false,result:'保存しました',...options}
 tasks.set(t.id,t)
 const job=key==='draw'?drawInOrder(t,work):work(t)
 taskBar()
 const position=artQueue.findIndex(item=>item.task===t)+1
 if($('jobs').getBoundingClientRect().bottom<0)msg(title+'　'+(position?'作画待ち '+position+' 番目':status))
 job.catch(e=>{if(e instanceof DrawingStopped)t.result=e.message;else t.error=e.message}).finally(()=>{
  t.done=true;taskBar();wake()
  if($('jobs').getBoundingClientRect().bottom<0)msg(t.title+'　'+(t.error?'エラーを画面上部で確認してください。':t.result))
 })
}
async function taskAction(op,id){
 const t=tasks.get(id)
 if(!t?.done)return
 if(op==='taskOpen')await t.open()
 else if(t.draft&&!confirm('未保存の設定案を閉じますか？'))return
 tasks.delete(id);taskBar()
}
function separateImage(t,image){
 t.action='画像を確認'
 t.open=()=>dialog(t.title,html`<img class="bigimage" src="${art(image)}" alt="生成した絵"><p>画像ファイルは資料庫に残っています。</p><a href="${art(image)}" download="${image}">画像を保存</a>`)
}
function releaseSheet(){
 noteOrigin=null;unsaved=false;sheet.close()
}
async function showTaskCard(id,base){
 await go('cards')
 if(id&&!db().cards[id])throw Error('対象の資料が削除されています。ゴミ箱から復元してください。')
 if(id){detail=id;revision=base;display()}
}
function launchDesign(role){
 readCard()
 const id=editing,base=+sheet.dataset.base,copy=clone(form),hint=sheet.dataset.hint
 const isProposal=!!sheet.querySelector('[data-do="moreNotes"]')
 const original=s.name,useNew=$('useNew')?.checked
 const refs=Object.fromEntries(linkOptions.map(([key])=>[key,latest(key)]))
 const first=role==='both'?'face':role
 const baseImage=copy.portraits?.[first]||Object.values(copy.portraits||{})[0]||copy.images[0]
 const request=imageRequest(refs,[copy.kind,copy.title,copy.look,copy.text,hint,...linkOptions.map(([key,l])=>card(key).title+' '+l)].join('\n'),'card',baseImage,undefined,role,role==='body'?copy.portraits?.face:'')
 if(!request)return
 releaseSheet()
 paintDesign({type:'design',id,base,copy,hint,isProposal,original,useNew,role,request})
}
function paintDesign(design,restore=null){
 const {id,base,copy,hint,isProposal,original,useNew,role,request}=design
 startTask('draw',copy.title+(role?'　'+portraitNames[role]:''),'設定画を作画中…',async t=>{
  for(const part of role==='both'?['face','body']:[role]){
   if(restore&&restore.part!==part)continue
   if(part){t.status=portraitNames[part]+'の基準画を作画中…';taskBar()}
   const {image}=await api('draw',{...request,revision:library.revision,portraitRole:part},restore,{design,part})
   restore=null
   if(part){
    if(copy.portraits?.[part==='face'?'body':'face']===image)throw Error('顔と全身が同じ画像になりました。編集画面で確認してください。')
    copy.portraits={...copy.portraits,[part]:image}
   }
   copy.images=[image,...copy.images.filter(k=>k!==image)]
   request.baseImage=image
  }
  t.result='設定画ができました。保存前に確認してください。'
  t.action='設定画を確認'
 },{restoring:!!restore,waiting:design,draft:true,action:'編集に戻る',open:async()=>{
  await showTaskCard(id,base)
  copy.links=Object.fromEntries(entries(copy.links).filter(([key])=>db().cards[key]))
  cardForm(id,isProposal?{card:copy,hint}:null,base,copy)
  if($('useNew'))$('useNew').checked=original===s.name&&!!useNew
  unsaved=true
  $('pictures').scrollIntoView({block:'center'})
 }})
}
// 短い保存処理と画面の切り替えが終わってから最新の資料を読み直す。
async function waitForEditor(){
 while(processing||switching)await new Promise(resolve=>setTimeout(resolve,100))
}
async function syncAfterTask(){
 await waitForEditor()
 const old=library
 const latest=await api('catalog',{})
 if(old!==library||processing||switching)return syncAfterTask()
 library=latest
 await refresh()
 renderFlow()
 if(page==='cards'&&!detail)results()
}
let panelWrites=Promise.resolve()
function saveBackgroundPanels(name,change){
 const write=panelWrites.then(()=>writePanels(name,change))
 panelWrites=write.then(()=>{},()=>{})
 return write
}
async function writePanels(name,change){
 await waitForEditor()
 const current=clone(scene(name))
 change(current)
 await saveScene(current,name)
 renderFlow()
}
function redrawHistory(p){
 const items=p.takes.map((t,i)=>t.redrawNote?
  html`<p class="proof"><b>案 ${i+1}</b>　${t.redrawNote}</p>`:'').filter(Boolean).reverse()
 return items.length?'<details class="redrawHistory"><summary>指示・コメント履歴　'+items.length+'</summary>'+items.join('')+'</details>':''
}
function redrawForm(i,p){
 currentPanel=i
 form=p
 sheet.dataset.redrawScene=s.name
 const image=form.takes[form.selected].image
 const refs=form.refsChosen?'手動で選んだ資料を維持します。':'必要な資料も選び直します。'
 const preview=html`<button class="redrawPreview" type="button" data-do="zoom" data-id="${image}" aria-label="元の絵を拡大"><span class="frame ${form.cut}"><img src="${art(image)}" alt="元の絵"></span></button>`
 dialog('コマ '+(i+1)+' を描き直す',
  '<div class="redrawForm">'+preview+'<div>'+
  html`<div class="subtle">${form.caption||'無言'}</div>`+
  '<label for="redrawNote">指示・コメント　<span class="subtle">任意 · 今回のみ</span></label>'+
  '<textarea rows="5" id="redrawNote" placeholder="例　構図と顔はそのまま。窓に映る街の光を弱めて、目線を少し下げて。"></textarea>'+
  '<div class="subtle">空欄なら原稿と前後の絵に沿って描きます。'+refs+'</div></div></div>'+
  '<details><summary>現在のコマの内容</summary>'+html`<p class="proof">${form.direction}</p>`+'</details>'+
  redrawHistory(form)+
  '<p class="subtle">前後のコマ、差分、元の絵、設定、コメントを確認し、最新の原稿から描き直します。作画後も直前の絵と見比べます。元の絵とネームは履歴に残ります。</p>'+
  '<div class="subtle">OpenAIに送信し、ネームを1回再設計します。'+reviewInfo()+'</div>',
  button('キャンセル','dismiss','','flat')+button('描き直す　⌘↵','sendRedraw','','primary'))
 const input=$('redrawNote')
 input.onkeydown=e=>{
  if(e.key!=='Enter'||!(e.ctrlKey||e.metaKey)||e.isComposing||e.repeat)return
  e.preventDefault()
  e.stopPropagation()
  act('sendRedraw')
 }
 input.focus({preventScroll:true})
}
function sendRedraw(){
 const name=sheet.dataset.redrawScene,i=currentPanel,p=form,note=val('redrawNote')
 if(note&&!library.redrawNotes)throw Error('この執筆室は更新前の版です。指示は未送信です。新版のManga Makerから開いてください。')
 checkArtTarget(name,i,p)
 releaseSheet()
 startRedraw(name,i,p,note)
}
function startRedraw(name,i,p,note,restore=null){
 startTask('draw',scene(name).title+'　コマ '+(i+1),'本文と前後のコマを読み直して再構成・作画中…',async t=>{
  const {version}=restore?s:await artState(name)
  if(!restore)checkArtTarget(name,i,p)
  const result=await api('produce',{mode:'redraw',name,index:i,version,revision:library.revision,redrawNote:note},restore)
  if(result.detached){
   separateImage(t,result.detached)
   t.result='作画中に本文・コマ・設定が変わったため、新しい絵を別に残しました。'
  }else{
   t.open=()=>go('panels',name);t.action='漫画を開く'
   t.result='新しいネームと絵を保存しました。'
  }
  await syncAfterTask()
 },{restoring:!!restore,waiting:{type:'redraw',name,i,p,note}})
}
function checkArtTarget(name,i,p){
 const now=scene(name).panels[i]
 if(now?.keepImage)throw Error('絵が固定されたため、作画を見送りました。')
 if(JSON.stringify(now)!==JSON.stringify(p))throw Error('待機中に対象のコマが変わりました。内容を確認して再依頼してください。')
}
function launchPaint(i){
 const name=s.name,x=scene(name),p=clone(x.panels[i])
 if(p.keepImage)throw Error('「絵を固定」を外してから描き直してください。')
 if(p.takes.length)return redrawForm(i,p)
 const sig=signature(p,x)
 const request=imageRequest(panelPins(p,x),p.direction,'panel','',i)
 if(!request)return
 paintPanel({type:'paint',name,i,p,sig,request})
}
function paintPanel(paint,restore=null){
 const {name,i,p,sig,request}=paint
 startTask('draw',scene(name).title+'　コマ '+(i+1),'作画中…',async t=>{
  if(!restore)checkArtTarget(name,i,p)
  if(!restore&&signature(p,scene(name))!==sig)throw Error('待機中に画風か参照設定が変わりました。確認して再依頼してください。')
  const {image,detached}=await api('draw',{...request,revision:library.revision},restore,{paint})
  separateImage(t,image)
  if(detached){
   t.result='前後のコマが変わったため、絵を別に残しました。'
   await syncAfterTask()
   return
  }
  t.status='作画済み · 保存中…'
  taskBar()
  await saveBackgroundPanels(name,now=>{
   const next=now.panels[i]
   if(!next||next.keepImage||next.source!==p.source||signature(next,now)!==sig||JSON.stringify(next.takes)!==JSON.stringify(p.takes)||
      next.selected!==p.selected||next.cut!==p.cut)throw Error('対象が変更されたため、絵を別に残しました。')
   next.takes.push({image,cut:'full',signature:sig});next.selected=next.takes.length-1;next.cut='full';delete next.redraw;delete next.revisionPending
  })
  t.open=()=>go('panels',name);t.action='漫画を開く'
 },{restoring:!!restore,waiting:paint})
}
function launchPlan(count){
 const name=s.name,key='plan:'+name
 checkTask(key)
 const request=api('plan',{name,version:s.version,key:s.key,count,body:false})
 releaseSheet()
 startPlan(name,request)
}
function startPlan(name,request){
 startTask('plan:'+name,scene(name).title,'ネームを作成中…',async t=>{
  const out=await request
  t.status='生成済み · 保存中…';taskBar()
  await saveBackgroundPanels(name,now=>now.panels.push(...out.panels))
  t.open=()=>go('panels',name);t.action='漫画を開く'
 })
}

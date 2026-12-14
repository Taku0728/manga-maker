let library, page='write', detail='', revision=0, filter='', query='', unsaved=false, processing=false
let form, editing='', linkOptions=[], currentPanel=-1, originalTakes=0, selection, toastTimer
const sheet=$('sheet'), work=$('workspace')
const db=()=>library.db
const entries=Object.entries
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const html=(x,...values)=>x.reduce((out,v,i)=>out+(i?esc(values[i-1]):'')+v,'')
const clone=x=>JSON.parse(JSON.stringify(x))
const art=key=>'/art/'+sessionKey+'/'+encodeURIComponent(key)
const thumb=key=>'/thumb/'+sessionKey+'/'+encodeURIComponent(key)
const button=(text,action,id='',cls='')=>html`<button type="button" data-do="${action}" data-id="${id}" class="${cls}">${text}</button>`
const option=(v,t,selected)=>'<option value="'+esc(v)+'"'+(selected?' selected':'')+'>'+esc(t)+'</option>'
const field=(label,id,v='',rows=0)=>html`<label for="${id}">${label}</label>`+(rows?html`<textarea id="${id}" rows="${rows}">${v}</textarea>`:html`<input id="${id}" value="${v}">`)
const pick=(label,id,opts,value)=>html`<label for="${id}">${label}</label><select id="${id}">`+opts.map(([k,v])=>option(k,v,k===value)).join('')+'</select>'
const val=id=>$(id).value.trim()
const check=x=>x?' checked':''
function msg(text){$('notice').hidden=false;$('notice').textContent=text;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('notice').hidden=true,3200)}
function scene(name=s.name){return db().scenes[name]??{title:name.slice(5),chapter:'',pins:{},panels:[]}}
function title(n=s.name){const x=scene(n);return [x.chapter,x.title].filter(Boolean).join('　')}
const card=(id,v)=>v?db().cards[id][v-1]:db().cards[id].at(-1)
const latest=id=>db().cards[id].length
const all=()=>Object.keys(db().cards)
const refThumb=c=>c.images.length?html`<img loading="lazy" decoding="async" src="${thumb(c.images[0])}" class="mini" alt="">`:''
const uses=id=>library.names.filter(n=>id in scene(n).pins)
const updated=x=>entries(x.pins).filter(([id,v])=>v!==latest(id)).length
function links(id,v){
 const c=card(id,v)
 return entries(c.links).map(([key,label])=>[key,label,'→']).concat(all().filter(key=>id in card(key).links).map(key=>[key,card(key).links[id],'←']))
}
function chips(pins,people){
 return entries(pins).map(([id,v])=>{
  const c=card(id,v),person=people?.get(id)
  const preview=person?person.roles.map(r=>refThumb({images:[person.slots[r]]})).join(''):refThumb(c)
  const label=person?(person.invalid?'要変更':person.roles.map(r=>portraitNames[r]).join('・')):''
  return '<button class="pill" data-do="inspect" data-id="'+esc(id)+'" data-version="'+v+'">'+preview+esc(c.title)+' <small>'+label+' v'+v+'</small>'+(v<latest(id)?'<span class="flag">新版</span>':'')+'</button>'
 }).join('')
}
function syncBindings(){
 if(!s||!library)return
 const box=$('bindings')
 box.innerHTML=button('参照設定　＋','bind')+chips(scene().pins)+'<span class="end"></span>'+button('場面の情報','meta','','flat')
 for(const option of $('scenes').options)option.text=title(option.value)
}
let noteOrigin=null
function showReference(id,v){
 selection=v
 dialog(card(id,v).title,summary(id,v),button('指示・コメント','notes',id,'flat')+button('資料庫で開く','jump',id))
}
function closeSheet(){
 if(unsaved&&!confirm('保存していない変更を破棄して閉じますか？'))return
 unsaved=false
 const origin=noteOrigin
 noteOrigin=null
 if(origin?.overlay){
  showReference(origin.id,origin.version)
  sheet.scrollTop=origin.scroll
 }else sheet.close()
}
function dialog(title,body,footer=''){
 unsaved=false
 sheet.innerHTML='<div class="head"><h2>'+esc(title)+'</h2>'+button(noteOrigin?'← 元の資料に戻る':'閉じる　×','dismiss','','end flat')+'</div><div class="inside">'+body+'</div><div class="foot"><span role="alert" id="problem"></span><span class="end"></span>'+footer+'</div>'
 if(!sheet.open)sheet.showModal()
 sheet.scrollTop=0
}
sheet.oncancel=e=>{e.preventDefault();if(!processing)closeSheet()}
sheet.oninput=e=>{if(!['searchRefs','uploadImage','refUpload','drawExtra'].includes(e.target.id))unsaved=true}
function finish(){unsaved=false;sheet.close();display()}
async function refresh(){
 const old=s.name
 await flush()
 const next=await api('load',{name:old})
 if(s.name===old&&!dirty()&&next.version===s.version){
  s=next
  $('scenes').replaceChildren(...library.names.map(n=>new Option(title(n),n)))
  $('scenes').value=old
  render()
 }
 syncBindings()
}
async function commit(action,value,id='',pin=''){
 const out=await api('update',{revision:library.revision,action,value,id,pin})
 library=out
 await refresh()
 refreshBatchArt()
 return out.saved
}
async function saveScene(x,n=s.name){await commit('scene',x,n)}
async function go(to,n=''){
 await flush()
 if(n&&n!==s.name)await change('load',{name:n})
 library=await api('catalog',{})
 if(to!=='write'&&to!=='panels')maximize(false)
 page=to==='panels'?'write':to;detail='';query='';filter=''
 await refresh()
 if(to==='panels')setPane('panels')
 else if(to==='write')setPane('comic')
 display()
 window.scrollTo(0,0)
}
function display(){
 $('writing').hidden=page!=='write';work.hidden=!$('writing').hidden
 document.querySelectorAll('[data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===page))
 syncBindings()
 if(page==='cards')detail?showCard():showCards()
 if(page==='outline')outline()
 if(page==='reading')reading()
 renderFlow(true)
}
function showCards(){
 const trashCount=entries(db().trash||{}).length
 work.innerHTML='<div class="bar"><h2>資料庫</h2><small>'+all().length+' 件</small><div class="end"></div>'+button('ゴミ箱'+(trashCount?'　'+trashCount:''),'trashList','','flat')+button('共通の画風','style')+button('＋ 新しい設定','newCard','','primary')+'</div><div class="filters" id="filters"></div><div class="grid" id="results"></div>'
 filters();results()
}
function filters(){
 $('filters').innerHTML=['',...library.kinds].map(k=>button(k||'すべて','kind',k,k===filter?'active':'')).join('')+'<span class="end"></span>'+html`<input type="search" id="find" placeholder="名前・別名・設定を検索" value="${query}" aria-label="資料を検索">`
 $('find').oninput=e=>{query=e.target.value;results()}
}
function matches(c,q){return [c.title,c.kind,c.text,c.look,c.aliases,c.label].join(' ').toLowerCase().includes(q.trim().toLowerCase())}
function results(){
 $('results').innerHTML=all().filter(id=>{const c=card(id);return (!filter||filter===c.kind)&&matches(c,query)}).map(id=>{
  const c=card(id)
  return html`<button class="tile" data-do="detail" data-id="${id}">`+(c.images.length?html`<img class="cover" data-kind="${c.kind}" loading="lazy" src="${art(c.images[0])}" alt="">`:html`<div class="cover">${c.kind}</div>`)+
  html`<div class="copy"><small class="kicker">${c.kind}　v${latest(id)}　${c.label}</small><b>${c.title}</b><div class="snip">${c.look||c.text||'外見未登録'}</div></div><div class="stripEnd">画像 ${c.images.length}　 関連 ${links(id).length}　 登場 ${uses(id).length} 場面</div></button>`
 }).join('')||'<div class="empty">該当する資料はありません。</div>'
}
function summary(id,v){
 const c=card(id,v)
 return '<div class="columns"><div>'+(c.images.length?html`<img class="bigimage" data-do="zoom" data-id="${c.images[0]}" src="${art(c.images[0])}" alt="${c.title}の基準画">`+gallery(c.images,false,c.portraits):'<div class="empty">基準画は未登録です。</div>')+
 '</div><div>'+html`<small class="kicker">${c.kind}　v${v}　${c.label}</small><h2>${c.title}</h2><small>${c.aliases}</small><h3>外見・描き分け</h3><p>${c.look||'未登録'}</p><h3>設定</h3><p>${c.text||'未登録'}</p>`+
 '<h3>関連する設定</h3><div class="actions">'+(links(id,v).map(([k,l,dir])=>button(dir+' '+card(k).title+'　'+l,'related',k)).join('')||'<small>リンクなし</small>')+'</div></div></div>'
}
function showCard(){
 const id=detail,v=revision||latest(id)
 work.innerHTML='<div class="bar">'+button('← 一覧','back')+'<select aria-label="設定の版" id="version">'+db().cards[id].map((c,i)=>option(i+1,'v'+(i+1)+'　'+c.label,v===i+1)).reverse().join('')+'</select><div class="end"></div>'+
 button('削除…','deleteCard',id,'flat removeCard')+button('指示・コメント','notes',id,'flat')+button('この場面で使う','pinOne',id)+button(card(id,v).candidate?'候補を確認・編集':'この版を元に編集','editCard',id,'primary')+'</div><div class="paper">'+summary(id,v)+'</div><h3>使用中の場面</h3>'+
 (uses(id).map(n=>'<div class="sceneRow"><div class="label">'+esc(title(n))+'</div><small>v'+scene(n).pins[id]+'</small>'+button('執筆へ','open',n)+button('漫画へ','comic',n)+'</div>').join('')||'<small>まだ使われていません。</small>')
 $('version').onchange=e=>{revision=+e.target.value;showCard()}
}
function confirmDeleteCard(id){
 const c=card(id),names=uses(id)
 const panels=names.reduce((n,k)=>n+scene(k).panels.filter(p=>p.refs===null||p.refs.includes(id)).length,0)
 const count=db().comments?.[id]?.length||0
 const reviews=library.names.some(n=>{const r=scene(n).review;return r&&(id in r.pins||Object.values(r.cards).some(c=>id in c.links))})
 dialog('資料を削除しますか？',
  '<div class="actions">'+refThumb(c)+html`<strong>${c.title}</strong><small>${c.kind}　全${latest(id)}版　コメント ${count} 件</small></div>`+
  (names.length?html`<p>本編の ${names.length} 場面・${panels} コマから参照を外します。</p><p class="subtle">${names.map(n=>title(n)).join('、')}</p>`:
    '<p>本編で使用中の場面はありません。</p>')+
  '<p>全ての版、基準画、コメントをゴミ箱に移し、ほかの資料とのリンクを外します。原稿と作画済みの絵は残ります。</p>'+
  (reviews?'<p class="removeCard">この資料を使う未反映のネーム更新案は無効になります。</p>':'')+
  '<small>資料庫の「ゴミ箱」から復元できます。</small>',
  button('キャンセル','dismiss')+button('ゴミ箱に移す','trashCard',id,'trashConfirm'))
 sheet.dataset.revision=library.revision
}
function trashList(){
 const items=entries(db().trash||{}).reverse()
 dialog('ゴミ箱　'+items.length+' 件',
  (items.length?'<p class="subtle">全ての版、画像、コメント、関連リンクを復元します。削除後に編集・移動したコマへの参照は戻らない場合があります。</p>':'')+
  (items.map(([id,item])=>{
   const c=item.versions.at(-1)
   return '<div class="sceneRow">'+refThumb(c)+html`<div class="label"><b>${c.title}</b><br><small>${c.kind}　全${item.versions.length}版　${item.stamp.replace('T',' ')} 削除</small></div>`+
     button('復元','restoreCard',id)+'</div>'
  }).join('')||'<p>ゴミ箱は空です。</p>'))
 sheet.dataset.revision=library.revision
}
async function moveCard(id,restore){
 if(sheet.dataset.revision!==library.revision)throw Error('資料庫が更新されました。閉じて内容を確認してください。')
 if(running('note:'+id))throw Error('この資料への回答が完了してから削除できます。')
 const name=restore?db().trash[id].versions.at(-1).title:card(id).title
 await commit(restore?'restore':'trash',null,id)
 detail=restore?id:''
 revision=restore?latest(id):0
 noteOrigin=null
 finish()
 msg('「'+name+'」を'+(restore?'復元しました。':'ゴミ箱に移しました。'))
}
const portraitNames={face:'顔',body:'全身',both:'顔と全身'}
function gallery(images,edit,portraits){
 return '<div class="rail">'+images.map((k,i)=>'<div class="thumb">'+html`<img loading="lazy" alt="資料 ${i+1}" data-do="zoom" data-id="${k}" decoding="async" src="${thumb(k)}">`+
  (portraits?html`<small>画像 ${i+1}　${portraits.face===k?'顔':portraits.body===k?'全身':''}</small>`:'')+
  (edit?((i?button(portraits?'表紙に':'基準に','primary',i):'<small>'+(portraits?'表紙':'基準画')+'</small>')+button('外す','unpic',i,'flat')):'')+'</div>').join('')+'</div>'
}
function uploadControl(){return '<input type="file" id="uploadImage" accept="image/png,image/jpeg,image/webp" hidden multiple>'+button('画像を追加','pick') }
async function upload(file){
 if(file.size>16*1024*1024)throw Error('画像は16MBまでです。')
 const content=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=()=>reject(r.error);r.readAsDataURL(file)})
 return (await api('upload',{content})).image
}
function cardForm(id,proposal=null,base=revision,restored=null){
 editing=id
 form=restored?clone(restored):proposal?clone(proposal.card):id?clone(card(id,base)):{title:'',kind:filter||'人物',label:'',aliases:'',text:'',look:'',links:{},images:[]}
 const c=form
 linkOptions=entries(c.links)
 dialog(proposal?'AIの修正案　｜　'+card(id,base).title:id?'設定を新版として保存':'新しい設定',
 (proposal?comparison(card(id,base),form):'')+
 '<div class="pair"><div>'+field('名前','cTitle',c.title)+'</div><div>'+pick('種類','cKind',library.kinds.map(k=>[k,k]),c.kind)+'</div></div>'+
 '<div class="pair"><div>'+field('別名・読み（読点区切り）','cAliases',c.aliases)+'</div><div>'+field('版の名前（例　旅立ちの頃）','cLabel',c.label)+'</div></div>'+
 field('外見・描き分け　｜　変えたくない色、形、材質、印','cLook',c.look,3)+field('設定　｜　人物の目的、場所の特徴、魔法の条件など','cText',c.text,4)+
 '<h3>関連する設定</h3><div id="relations"></div>'+button('＋ リンクを追加','addLink','','flat')+
 '<h3>資料画像</h3><div id="pictures"></div><div class="actions">'+uploadControl()+'<span id="designTools"></span></div><p class="subtle" id="pictureHint"></p>'+
 (id?'<label><input type="checkbox" id="useNew"'+check(!!proposal&&scene().pins[id]===base)+'> 新版を今の場面「'+esc(scene().title)+'」で使う</label>':''),
 (proposal?button('さらに指示','moreNotes',id,'flat'):'')+button(proposal?'新版として保存':c.candidate?'確認して保存':'保存','saveCard','','primary'))
 sheet.dataset.base=base;sheet.dataset.hint=proposal?.hint||''
 $('cKind').onchange=pictures
 drawLinks();pictures()
}
function readLinks(){linkOptions=[...sheet.querySelectorAll('.linkrow')].map(row=>[row.querySelector('select').value,row.querySelector('input').value.trim()])}
function drawLinks(){
 $('relations').innerHTML=linkOptions.map(([id,text],i)=>'<div class="linkrow"><select aria-label="関連先">'+option('','選ぶ',!id)+all().filter(k=>k!==editing).map(k=>option(k,card(k).title,id===k)).join('')+'</select>'+html`<input aria-label="関係" placeholder="着用する、初めて訪れる…" value="${text}">`+button('外す','unlink',i,'flat')+'</div>').join('')
}
function pictures(){
 const person=val('cKind')==='人物'&&!!library.portraitRules
 const portraits=form.portraits||{}
 const slot=role=>{
  const image=portraits[role],label=portraitNames[role]
  const choices=[['','未指定'],...form.images.map((k,i)=>[k,'画像 '+(i+1)])]
  return '<div class="portraitSlot">'+(image?refThumbButton(image,label):'<span class="portraitBlank">'+label+'</span>')+
   '<div>'+pick(label+'の基準画','portrait-'+role,choices,image||'')+button(label+'を生成…','design',role)+'</div></div>'
 }
 $('pictures').innerHTML=(person?'<div class="pair">'+slot('face')+slot('body')+'</div>':'')+gallery(form.images,true,person?portraits:null)
 $('designTools').innerHTML=person?button('顔と全身を順に生成…','design','both'):button(sheet.dataset.hint?'基準画も修正…':'設定画を生成…','design')
 $('pictureHint').textContent=person?'画像を追加して顔・全身に別々の画像を選ぶか、生成してください。どちらも未指定なら先頭の画像を使います。変更後は保存してください。':'先頭の1枚を基準画として使います。画像の追加・生成後に保存してください。'
 if(person)for(const role of ['face','body'])$('portrait-'+role).onchange=e=>{
  const image=e.target.value
  if(image&&image===portraits[role==='face'?'body':'face']){
   e.target.value=portraits[role]||''
   $('problem').textContent='顔と全身には別々の画像を選んでください。'
   return
  }
  $('problem').textContent=''
  if(image)portraits[role]=image
  else delete portraits[role]
  form.portraits=portraits
  unsaved=true;pictures()
 }
}
function readCard(){
 readLinks()
 if(linkOptions.some(([k,l])=>!k||!l)||new Set(linkOptions.map(x=>x[0])).size!==linkOptions.length)throw Error('リンク先は重複させず、関係も入力してください。')
 if(val('cKind')!=='人物'||!Object.keys(form.portraits||{}).length)delete form.portraits
 if(!val('cTitle'))throw Error('名前を入力してください。')
 Object.assign(form,{title:val('cTitle'),kind:val('cKind'),text:val('cText'),look:val('cLook'),label:val('cLabel'),aliases:val('cAliases'),links:Object.fromEntries(linkOptions)})
}
function imageRequest(refs,direction,mode,baseImage='',index,role='',faceImage=''){
 const context=mode==='panel'?'対応する原稿と前後のコマ、'+(db().styleImage?'画風見本、':''):''
 const people=mode==='panel'?refSelection(scene().panels[index]).people:new Map()
 const labels=entries(refs).map(([id,v])=>card(id,v).title+' v'+v+(people.has(id)?'（'+people.get(id).roles.map(r=>portraitNames[r]).join('・')+'）':''))
 const count=mode==='panel'?refImages(scene().panels[index]).size:new Set([baseImage,faceImage,...entries(refs).map(([id,v])=>card(id,v).images[0])].filter(Boolean)).size
 if(mode==='panel'){
  const extra=scene().panels[index].extraImages?.length
  if(extra)labels.push('このコマ専用の画像 '+extra+'枚')
  if(count>8||[...people.values()].some(v=>v.invalid)){editRefs(index);checkPanelRefs(form)}
 }
 const amount=role==='both'?'顔のあと、その顔を参照して全身を描きます。計2枚':role?portraitNames[role]+'の基準画を1枚':'1枚'
 if(!confirm('Codexの内蔵作画で'+amount+'仕上げます。'+reviewInfo()+'\n\nOpenAIに送るもの　共通の画風、'+context+'以下の内容と参照設定、基準画 '+count+' 枚\n'+labels.join('、')+'\n\n'+direction))return
 return {mode,refs,direction,baseImage,faceImage,name:s.name,index}
}
function bindingForm(){
 const x=scene()
 const mentions=c=>[c.title,...c.aliases.split(/[、,，]/)].some(w=>w.trim()&&[s.draft,s.memo].join('\n').includes(w.trim()))
 const score=id=>id in x.pins?2:mentions(card(id))?1:0
 dialog('参照設定　｜　'+x.title,'<p class="subtle">選んだ版の設定を推敲と漫画に使用します。新版ができても自動で切り替わりません。</p>'+
 field('名前・設定を検索','searchRefs')+'<div id="refList">'+all().sort((a,b)=>score(b)-score(a)).map(id=>{
  const c=card(id,x.pins[id])
  return html`<div class="binding" data-ref="${id}">`+'<input type="checkbox" aria-label="'+esc(c.title)+'"'+check(id in x.pins)+'>'+refThumb(c)+'<div class="label"><b>'+esc(c.title)+'</b> <small>'+esc(c.kind)+'</small> '+
  (score(id)===1?'<span class="flag">原稿に登場</span>':'')+'</div><select aria-label="使う版">'+db().cards[id].map((v,i)=>option(i+1,'v'+(i+1)+'　'+(v.label||v.title),i+1===(x.pins[id]||latest(id)))).reverse().join('')+'</select></div>'
 }).join('')+'</div>',button('設定を反映','applyPins','','primary'))
 $('searchRefs').oninput=()=>sheet.querySelectorAll('[data-ref]').forEach(row=>row.hidden=!matches(card(row.dataset.ref),val('searchRefs')))
 for(const row of sheet.querySelectorAll('[data-ref]')){
  row.querySelector('select').onchange=()=>row.querySelector('input').checked=true
  row.querySelector('.label').onclick=()=>row.querySelector('input').click()
 }
}
async function applyPins(){
 const x=clone(scene())
 x.pins=Object.fromEntries([...sheet.querySelectorAll('[data-ref]')].filter(row=>row.querySelector('input').checked).map(row=>[row.dataset.ref,+row.querySelector('select').value]))
 const affected=x.panels.filter(p=>p.refs?.some(id=>!(id in x.pins)))
 if(affected.length&&!confirm(affected.length+' コマから対象の参照を外します。過去の絵は残ります。続けますか？'))return
 for(const p of affected)p.refs=p.refs.filter(id=>id in x.pins)
 for(const p of x.panels)if(p.portraitModes)saveModes(p,Object.fromEntries(entries(p.portraitModes).filter(([id])=>id in x.pins)))
 await saveScene(x);finish();msg('参照する設定を保存しました')
}
function metadata(n){
 editing=n
 const x=scene(n)
 dialog('場面の情報',field('場面名','sceneTitle',x.title)+field('章（同じ名前でグループ化）','chapter',x.chapter)+'<datalist id="chapters">'+[...new Set(library.names.map(k=>scene(k).chapter))].filter(Boolean).map(c=>option(c,c,false)).join('')+'</datalist><p class="subtle">保存先のフォルダ名は変わりません。<br>'+esc(n)+'</p>',button('保存','saveMeta','','primary'))
 $('chapter').setAttribute('list','chapters')
}
function download(name,content,mime){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([content],{type:mime}));a.download=name;a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),60000)
}
async function manuscript(){
 const book=await api('book',{})
 if(!Object.keys(book).length)throw Error('本番の場面に原稿を書くと書き出せます。')
 let output='# '+$('workTitle').textContent+'\n\n',prev=''
 for(const [n,text] of entries(book)){
  const x=scene(n)
  if(x.chapter&&prev!==x.chapter)output+='## '+x.chapter+'\n\n'
  prev=x.chapter
  output+=text+'\n\n'
 }
 download($('workTitle').textContent+'.md',output,'text/markdown;charset=utf-8')
}
function panelPins(p,x=scene()){
 return p.refs==null?x.pins:Object.fromEntries(p.refs.map(id=>[id,x.pins[id]]))
}
function refSelection(p,x=scene()){
 const images=new Set(p.extraImages||[]),people=new Map(),optional=[]
 const classify=text=>library.portraitRules.find(([,pattern])=>new RegExp(pattern).test(text))?.[0]
 for(const [id,v] of entries(panelPins(p,x))){
  const c=card(id,v),slots=c.portraits||{},mode=p.portraitModes?.[id]
  if(!slots.face&&!slots.body&&!mode){
   if(c.images.length)images.add(c.images[0])
   continue
  }
  const subject=p.direction.split(/[。！？\n]/).filter(line=>line.includes(c.title)).join(' ')
  const auto=classify(subject)||classify(p.direction)||'both'
  const use=mode||(slots.face&&slots.body?auto:slots.face?'face':'body')
  const item={slots,mode,roles:[],invalid:false}
  people.set(id,item)
  for(const role of use==='both'?['face','body']:[use]){
   if(!slots[role])item.invalid=true
   else if(!mode&&use==='both'&&role==='body')optional.push(item)
   else{images.add(slots[role]);item.roles.push(role)}
  }
 }
 for(const item of optional)if(images.size<8||images.has(item.slots.body)){
  item.roles.push('body');images.add(item.slots.body)
 }
 return {images,people}
}
function refImages(p,x=scene()){return refSelection(p,x).images}
function saveModes(p,modes){
 if(Object.keys(modes).length)p.portraitModes=modes
 else delete p.portraitModes
}
function checkPanelRefs(p){
 const {images,people}=refSelection(p)
 if(images.size>8)throw Error('このコマの基準画を8枚以内に絞ってください。')
 if([...people.values()].some(v=>v.invalid))throw Error('参照先の版にない人物基準画があります。「自動」か登録済みの画像を選んでください。')
}
function refSummary(p,i){
 const {images,people}=refSelection(p)
 const count=images.size,items=entries(panelPins(p))
 const preview=chips(Object.fromEntries(items.slice(0,3)),people)
 return '<div class="actions panelRefLine">'+button('基準画 '+count+'枚　変更','editRefs',i,'refEdit')+
  (count>8?'<span class="flag">8枚以内に調整</span>':'')+preview+
  (items.length>3?'<small>ほか'+(items.length-3)+'件</small>':'')+
  (p.extraImages?.length?'<small>画像のみ '+p.extraImages.length+'枚</small>':'')+'</div>'
}
function refPicker(){
 return '<div class="refPicker"><div class="actions"><b id="refCount" aria-live="polite"></b><div class="end"></div>'+
  button('前回の資料を選ぶ','lastRefs','','flat')+button('すべて外す','clearRefs','','flat')+'</div>'+
  '<div id="chosenRefs" class="actions"></div><small id="portraitInfo"></small>'+
  '<p class="subtle">このコマの次回作画から反映します。前回の資料は今の場面に残っている版で選びます。前後のコマと画風見本は別に参照します。</p>'+
  '<div class="refSearch"><input id="searchRefs" type="search" aria-label="資料を検索" placeholder="資料名・別名・設定で検索">'+
  (library.panelImages?'<input hidden type="file" multiple accept="image/png,image/jpeg,image/webp" id="refUpload">'+button('画像を追加…','uploadRef'):'')+
  '</div><div class="actions refBrowse">'+
  '<button type="button" data-do="browseRefs" data-id="scene" aria-pressed="false">場面の資料</button>'+
  (library.panelImages?'<button type="button" data-do="browseRefs" data-id="images" aria-pressed="false">画像だけ</button>':'')+
  '<small id="refRange" role="status">検索するか、候補を選んで表示</small></div><div id="refChoices"></div></div>'
}
function previousRefs(){
 const sig=form.takes[form.selected]?.signature
 if(!sig?.startsWith('['))return []
 return Object.keys(JSON.parse(sig)[1]).filter(id=>id in scene().pins)
}
function initRefPicker(){
 const input=$('searchRefs')
 let timer
 const search=()=>{
  clearTimeout(timer)
  $('refChoices').dataset.scope=''
  timer=setTimeout(()=>{
   if(input.isConnected&&sheet.open)showRefPage($('refChoices').dataset.scope)
  },160)
 }
 input.oninput=e=>{if(!e.isComposing)search()}
 input.oncompositionend=search
 const direction=sheet.querySelector('#direction')
 if(direction)direction.oninput=()=>{form.direction=direction.value.trim();renderRefChoices()}
 $('chosenRefs').onchange=e=>{
  const id=e.target.dataset.portrait
  if(!id)return
  const modes={...form.portraitModes}
  if(e.target.value)modes[id]=e.target.value
  else delete modes[id]
  saveModes(form,modes)
  if(form.refs===null)form.refs=Object.keys(scene().pins)
  form.refsChosen=true;unsaved=true
  renderRefChoices()
  $('chosenRefs').querySelectorAll('select').forEach(el=>{if(el.dataset.portrait===id)el.focus()})
 }
 sheet.querySelector('[data-do="lastRefs"]').hidden=!previousRefs().length
 renderRefChoices()
}
function refThumbButton(image,title){
 return image?html`<button type="button" class="refPreview" data-do="zoom" data-id="${image}" aria-label="${title}を拡大"><img loading="lazy" decoding="async" src="${thumb(image)}" alt=""></button>`:''
}
function renderRefChoices(){
 const chosen=panelPins(form),extras=form.extraImages||[]
 const {images,people}=refSelection(form),count=images.size
 const legacy=entries(chosen).map(([id,v])=>card(id,v)).filter(c=>c.kind==='人物'&&!c.portraits).map(c=>c.title)
 $('portraitInfo').textContent=legacy.length?legacy.join('、')+' は顔・全身が未指定です。資料庫で割り当て、場面の参照版を更新するとここで切り替えられます。':people.size?'「自動」はコマの内容から人物ごとに選びます。描き直すと新しい構図で選び直します。':''
 $('refCount').textContent='基準画 '+count+' / 8枚'+(form.refs===null?'　場面の全資料を参照中':'')
 $('refCount').classList.toggle('flag',count>8)
 const chip=(image,title,op,key)=>'<span class="refChip">'+refThumbButton(image,title)+esc(title)+
  html`<button type="button" class="flat" data-do="${op}" data-id="${key}" aria-label="${title}を外す">×</button></span>`
 const chipsHTML=entries(chosen).map(([id,v])=>{
  const c=card(id,v),person=people.get(id)
  if(!person)return chip(c.images[0],c.title,'toggleRef',id)
  const {slots,roles,mode,invalid}=person
  const options=option('','自動'+(!mode?' · '+roles.map(r=>portraitNames[r]).join('と'):''),!mode)+
   entries(portraitNames).filter(([k])=>k==='both'?slots.face&&slots.body:slots[k]).map(([k,v])=>option(k,v,k===mode)).join('')
  return '<span class="refChip">'+roles.map(r=>refThumbButton(slots[r],c.title+'の'+portraitNames[r])).join('')+
   html`<b>${c.title}</b><select data-portrait="${id}" aria-label="${c.title}の基準画">`+options+
   (invalid?option(mode,'未登録 · 要変更',true):'')+'</select>'+
   html`<button type="button" class="flat" data-do="toggleRef" data-id="${id}" aria-label="${c.title}を外す">×</button></span>`
 }).join('')+
  extras.map((image,i)=>chip(image,'画像 '+(i+1),'togglePic',image)).join('')||'<small>このコマの基準画は未選択です。</small>'
 const selectedBox=$('chosenRefs')
 if(selectedBox.previewHTML!==chipsHTML){
  selectedBox.innerHTML=chipsHTML
  selectedBox.previewHTML=chipsHTML
 }
 // コマや作画指示の変更時は、候補の画像を作り直さない。
 for(const el of $('refChoices').querySelectorAll('button[aria-pressed]')){
  const {do:op,id}=el.dataset
  const active=op==='toggleRef'?id in chosen:extras.includes(id)
  if(el.getAttribute('aria-pressed')===String(active))continue
  el.setAttribute('aria-pressed',String(active))
  el.closest('.refTile').classList.toggle('chosen',active)
  el.querySelector('span').textContent=active?'✓ 外す':'＋ 追加'
 }
}
const refPageSize=8
function showRefPage(scope,page=0){
 const box=$('refChoices'),search=val('searchRefs')
 box.dataset.scope=scope
 for(const el of sheet.querySelectorAll('[data-do="browseRefs"]'))el.setAttribute('aria-pressed',String(el.dataset.id===scope))
 if(!scope&&!search){
  box.innerHTML=''
  $('refRange').textContent='検索するか、候補を選んで表示'
  return
 }
 const pins=scene().pins,chosen=panelPins(form),extras=form.extraImages||[]
 const start=page*refPageSize,stop=start+refPageSize,tiles=[]
 let total=0
 function tile(image,title,sub,op,key,active){
  tiles.push('<div class="refTile'+(active?' chosen':'')+'">'+refThumbButton(image,title)+
   html`<button type="button" data-do="${op}" data-id="${key}" aria-pressed="${active}"><strong>${title}</strong><small>${sub}</small><span>${active?'✓ 外す':'＋ 追加'}</span></button></div>`)
 }
 if(scope!=='images')for(const [id,v] of entries(pins)){
  const c=card(id,v)
  if(search&&!matches(c,search))continue
  const index=total++
  if(index<start||index>=stop)continue
  tile(c.images[0],c.title,'場面の資料 · v'+v+(c.images.length?'':' · 画像なし'),'toggleRef',id,id in chosen)
 }
 if(scope!=='scene'&&library.panelImages)for(const id of all()){
  const v=pins[id]??latest(id),c=card(id,v)
  if(search&&!matches(c,search))continue
  const first=id in pins?1:0
  const begin=first+Math.max(0,start-total),end=Math.min(c.images.length,first+stop-total)
  for(let j=begin;j<end;j++){
   const image=c.images[j]
   tile(image,c.title,'画像のみ · v'+v+' · '+(j+1),'togglePic',image,extras.includes(image))
  }
  total+=Math.max(0,c.images.length-first)
 }
 if(page&&start>=total){showRefPage(scope,Math.max(0,Math.ceil(total/refPageSize)-1));return}
 $('refRange').textContent=total?(start+1)+'〜'+Math.min(stop,total)+' / '+total+' 件':'該当する資料はありません'
 const pages=total>refPageSize?'<div class="actions refPages">'+
  (page?button('← 前へ','refPage',page-1):'')+
  (stop<total?button('次へ →','refPage',page+1,'end'):'')+'</div>':''
 box.innerHTML=pages+'<div class="refGrid">'+tiles.join('')+'</div>'
}
function setPanelRefs(refs,extras){
 const modes=Object.fromEntries(entries(form.portraitModes||{}).filter(([id])=>refs.includes(id)))
 const candidate={...form,refs,extraImages:extras,portraitModes:modes}
 const count=refImages(candidate).size
 if(count>8&&count>refImages(form).size)throw Error('基準画は8枚までです。選択中の画像を外してください。')
 form.refs=refs
 saveModes(form,modes)
 form.refsChosen=true
 if(extras.length)form.extraImages=extras
 else delete form.extraImages
 unsaved=true
 renderRefChoices()
}
function togglePanelRef(op,id){
 const refs=Object.keys(panelPins(form)),extras=form.extraImages||[]
 const toggle=list=>list.includes(id)?list.filter(k=>k!==id):[...list,id]
 if(op==='clearRefs')setPanelRefs([],[])
 else if(op==='lastRefs')setPanelRefs(previousRefs(),extras)
 else if(op==='toggleRef')setPanelRefs(toggle(refs),extras)
 else setPanelRefs(refs,toggle(extras))
}
function editRefs(i){
 currentPanel=i
 form=clone(scene().panels[i])
 dialog('コマ '+(i+1)+' の基準画',html`<p class="subtle">${form.direction}</p>`+refPicker(),button('このコマに保存','saveRefs','','primary'))
 initRefPicker()
}

function signature(p,x=scene()){return JSON.stringify([p.direction,panelPins(p,x),db().style,...(db().styleImage?[db().styleImage]:[]),...(p.extraImages?.length?[p.extraImages]:[]),...(p.portraitModes?[p.portraitModes]:[]),...(p.authorHint?[p.authorHint]:[])])}
function selected(p){return p.redraw?undefined:p.takes[p.selected]}
function changed(p,x=scene()){return selected(p)&&selected(p).signature!==signature(p,x)}
function newPanel(){return {direction:'',caption:'',tone:'内語',place:'below',gap:1,refs:[],takes:[],selected:0,cut:'full'}}
function keepImageControl(p,i){
 if(!p.takes.length)return ''
 const hint=p.resumeRedraw?'解除すると再作画待ちに戻ります。':'原稿が変わってもこの絵を残します。文字と余白は調整できます。'
 return html`<label class="keepImage" title="${hint}"><input type="checkbox" data-do="keepImage" data-id="${i}" aria-label="コマ ${i+1} の絵を固定"`+
  check(!!p.keepImage)+'>'+(p.redraw?'前の絵を固定':'絵を固定')+'</label>'
}
async function toggleKeepImage(i){
 const comparing=sheet.open,scroll=sheet.scrollTop,enabled=!scene().panels[i].keepImage
 const reviewed=s.progress.ready
 await commit('keepImage',{index:i,enabled},s.name)
 refreshBatchArt()
 renderFlow(true)
 if(comparing&&s.progress.edit){
  compare()
  sheet.scrollTop=scroll
  if(reviewed&&!s.progress.ready)$('problem').textContent='固定する絵が変わりました。更新案を作り直してください。'
 }
 const root=comparing?sheet:$('panelTools')
 root.querySelector('[data-do="keepImage"][data-id="'+i+'"]')?.focus({preventScroll:true})
}
function panels(){
 const x=scene()
 const tools=$('panelTools'),top=tools.scrollTop
 tools.innerHTML='<div class="actions panelActions">'+button('＋ コマを追加','newPanel','','primary')+button('別案を追加…','plan')+button('共通の画風','style')+button('出力…','reader')+'</div>'+
 reviewBar()+(x.retired?.length?button('差し替え前のコマ','historyPanels','','flat'):'')+
 (x.panels.map((p,i)=>{
  const take=p.takes[p.selected]
  return '<div class="strip" data-index="'+i+'"><div class="drawing">'+(take?html`<div class="frame ${p.cut}"><img src="${art(take.image)}" data-do="zoom" data-id="${take.image}" loading="lazy" alt="コマ ${i+1}"></div>`:'<small>作画前</small>')+'</div><div class="copy"><div class="actions"><b class="kicker">'+String(i+1).padStart(2,'0')+' / '+x.panels.length+'</b>'+
  (s.progress.affected.includes(i)?'<span class="flag">原稿に変更</span>':'')+
  (p.source?button('原稿へ','focusSource',i,'flat'):'')+
  keepImageControl(p,i)+(p.redraw?'<span class="flag">再作画待ち・前の絵を表示中</span>':'')+
  (s.progress.outdated?.includes(i)?'<span class="flag">更新待ち・前の絵を表示中</span>':p.keepImage&&changed(p)?'<small>変更あり・固定画を維持</small>':'')+'<div class="end"></div>'+(i?button('↑','panelUp',i,'compact'):'')+(i<x.panels.length-1?button('↓','panelDown',i,'compact'):'')+
  button('編集','editPanel',i)+button('外す','removePanel',i,'flat')+'</div>'+(p.revisionReason?html`<details><summary>演出の変更履歴</summary><small>${p.revisionReason}</small></details>`:'')+'<p>'+esc(p.direction)+'</p>'+(p.caption?html`<blockquote><small>${p.tone}　</small>${p.caption}</blockquote>`:'<small>無言</small>')+
  refSummary(p,i)+'<div class="actions"><div class="end"></div>'+button('画像 '+p.takes.length,'takes',i)+(p.keepImage?'<button type="button" disabled title="絵の固定を解除すると描き直せます">描き直す…</button>':button(p.takes.length?'描き直す…':'作画する…','paint',i,'primary'))+'</div></div></div>'
 }).join('')||'<div class="empty">「漫画制作」で原稿からネームと設定を生成できます。手作業でコマを追加することもできます。</div>')
 tools.scrollTop=top
}
function panelForm(i){
 currentPanel=i
 form=i<0?newPanel():clone(scene().panels[i])
 originalTakes=form.takes.length
 dialog(i<0?'新しいコマ':'コマ '+(i+1),field(form.source?'見出し（同じ原稿を分けるときは、このコマで描く瞬間）':'描く内容（原稿との対応がないコマ）','direction',form.direction,2)+
 (form.source?field('作画の補足（任意・空欄なら原稿に沿って描きます）','authorHint',form.authorHint||'',2):'')+
 pick('文字の種類','tone',['内語','台詞','語り'].map(x=>[x,x]),form.tone)+field('文字　｜　空欄なら無言。絵で伝わる説明は省く','caption',form.caption,3)+
 '<div class="pair"><div>'+pick('文字の位置','place',[['above','上'],['below','下'],['right','絵の右に重ねる'],['left','絵の左に重ねる']],form.place)+'</div><div>'+pick('次のコマまで','gap',[[0,'短く'],[1,'標準'],[2,'長く']],form.gap)+'</div><div>'+pick('画像範囲','cut',[['full','全体'],['top','上 1/3'],['middle','中 1/3'],['bottom','下 1/3']],form.cut)+'</div></div>'+
 refPicker(),button('保存','savePanel','','primary'))
 $('cut').disabled=!!form.keepImage
 initRefPicker()
}
function getTakes(i){
 const p=scene().panels[i]
 if(p.keepImage){
  dialog('コマ '+(i+1)+' の画像','<p>絵を固定しています。画像を変更するには固定を解除してください。</p>'+gallery(p.takes.map(t=>t.image),false)+redrawHistory(p))
  return
 }
 currentPanel=i
 form=clone(scene().panels[i])
 originalTakes=form.takes.length
 dialog('コマ '+(i+1)+' の画像','<p>'+(form.redraw?'以前の絵を選んで保存すると、このコマの再作画待ちを解除します。':'')+'画像を拡大して比較し、使う1枚を選べます。</p><div id="takes"></div>'+redrawHistory(form)+uploadControl(),button('選択を保存','saveTake','','primary'))
 drawTakes()
}
function drawTakes(){
 $('takes').innerHTML='<div class="rail">'+form.takes.map((t,i)=>'<div class="thumb">'+html`<img loading="lazy" src="${art(t.image)}" data-do="zoom" data-id="${t.image}" alt="案 ${i+1}">`+button(!form.redraw&&i===form.selected?'選択中':'案 '+(i+1),'take',i,!form.redraw&&i===form.selected?'primary':'')+'</div>').join('')+'</div>'
}
function planForm(){
 dialog('場面全体から別案を追加','<p>場面全体から指定した数のネームを作ります。作画は「漫画制作」の「作画待ちの設定画とコマだけ」で続けられます。</p>'+
 field('コマ数（1以上）','amount','4')+'<p class="subtle">絵で伝わる場面は無言にします。台詞・内語は短く調整し、語りは必要な箇所に絞ります。選択した原稿・場面メモ・参照設定の文章をAIに送信します。結果は既存のコマの後に追加します。作画はまだ行いません。</p>',
 button('送信してネームを生成','makePlan','','primary'))
 $('amount').type='number';$('amount').min=1
 $('amount').oninput=()=>sheet.querySelector('[data-do="makePlan"]').textContent='ネームを生成（AI '+Math.ceil(Number(val('amount'))/12)+' 回）'
 $('amount').oninput()
}
const comicCSS=`
.scrollbook{width:min(100%,690px);margin:auto;background:#05070b;color:#e9eef5;font:clamp(16px,4vw,22px)/1.9 "Hiragino Mincho ProN",YuMincho,serif}
.scrollbook h1{font:500 23px "Hiragino Mincho ProN",YuMincho,serif;letter-spacing:.28em;text-align:center;padding:68px 0;margin:0}
.scrollbook .beat{position:relative;overflow:hidden}
.scrollbook .beat.g0{padding-bottom:3%}.scrollbook .beat.g1{padding-bottom:13%}.scrollbook .beat.g2{padding-bottom:35%}
.frame{width:100%;overflow:hidden;position:relative}
.frame img{width:100%;height:auto;display:block}
.frame:not(.full){aspect-ratio:2.06}
.frame:not(.full) img{position:absolute;inset:0;object-fit:cover;height:100%;width:100%}
.frame.top img{object-position:center top}.frame.bottom img{object-position:center bottom}
.scrollbook .words{white-space:pre-wrap;overflow-wrap:anywhere;letter-spacing:.08em;margin:0 auto;padding:6% 0;max-width:80%;width:fit-content}
.scrollbook .imageBox{position:relative}
.scrollbook .words.台詞{border-radius:42px;background:#fff;color:#121d28;padding:14px 23px;margin:14px auto}
.scrollbook .words.内語{color:#eff5ff;padding-block:10%;font-weight:500}
.scrollbook .words.語り{font-size:.85em;color:#c5d5e5}
.scrollbook .words.right,.scrollbook .words.left{position:absolute;top:8%;padding:10px 12px;max-width:80%;border-radius:12px;background:#08111fc9}
.scrollbook .words.right{right:5%}.scrollbook .words.left{left:5%}
.scrollbook .words.台詞.right,.scrollbook .words.台詞.left{background:white}
.scrollbook.silent .words{visibility:hidden}
.scrollbook .rough{background:#18242b;padding:15%;font-size:16px;color:#d1deda;white-space:pre-wrap}
.scrollbook .finish{text-align:center;letter-spacing:.4em;font-size:1.4em;padding:70px 0}
`
document.head.insertAdjacentHTML('beforeend','<style>'+comicCSS+'</style>')
document.body.insertAdjacentHTML('beforeend','<dialog id="reader"></dialog>')
function range(scope){
 if(scope==='one')return [s.name]
 return library.names.filter(n=>(scope==='book'||scene(n).chapter===scene().chapter)&&scene(n).panels.length)
}
function comicBlock(list,drawnOnly=false,mode='export'){
 const items=list.flatMap(n=>scene(n).panels.map((p,index)=>({p,index,name:n}))).filter(({p})=>!drawnOnly||selected(p))
 if(!items.length)throw Error('まだコマがありません。')
 const blocks=items.map(({p,index,name},i)=>{
  const t=selected(p)
  const overlay=['left','right'].includes(p.place)&&p.caption.length<=22&&p.caption.split('\n').length<=2
  const place=overlay?p.place:p.place==='above'?'above':'below'
  const words=p.caption?html`<div class="words ${place} ${p.tone}">${p.caption}</div>`:''
  const pic=t?html`<div class="frame ${p.cut}"><img loading="lazy" alt="コマ ${i+1}" src="${art(t.image)}"></div>`:html`<div class="rough">${p.direction}</div>`
  const link=mode!=='export'&&p.source?html` role="button" tabindex="0" data-do="focusSource" data-id="${index}" data-scene="${name}" data-source="${p.source}" aria-label="コマ ${index+1} の原稿へ" title="原稿へ"`:''
  return '<div class="beat g'+p.gap+'"'+link+'>'+(place==='above'?words:'')+'<div class="imageBox">'+pic+(overlay?words:'')+'</div>'+(place==='below'?words:'')+'</div>'
 }).join('')
 if(mode==='inline')return '<article class="scrollbook">'+blocks+'</article>'
 return '<article class="scrollbook"><h1>'+esc($('workTitle').textContent)+'</h1>'+blocks+'<div class="finish">'+esc($('workTitle').textContent)+'</div></article>'
}
function quickRead(){
 const here=scene().panels
 if(here.some(selected))return readComic('one')
 const drawn=range('book').filter(n=>scene(n).panels.some(selected))
 if(drawn.length)return readComic('book')
 readComic('one')
}
function readComic(scope,showRough=false){
 const list=scope.startsWith('scene:')?[scope.slice(6)]:range(scope),items=list.flatMap(n=>scene(n).panels)
 const drawn=items.filter(selected).length,rough=items.length-drawn
 const box=$('reader')
 const label=scope.startsWith('scene:')?title(list[0]):scope==='one'?title():scope==='chapter'?'この章':'全編'
 const manuscript=html`<article class="scrollbook"><h1>${title()}</h1><div class="draftRead"><small>ネーム制作前の原稿</small><p>${draft.value||'まだ原稿がありません。'}</p></div></article>`
 const content=items.length?comicBlock(list,!showRough&&drawn>0,'reader'):manuscript
 const alt=scope==='one'&&range('book').some(n=>n!==s.name)?button('全編','readScope','book'):
  scope!=='one'?button('今の場面','readScope','one'):''
 const toggle=drawn&&rough?button(showRough?'絵だけ読む':'ネームも表示','readRough',showRough?'0':'1'):''
 const count=drawn&&(!showRough||!rough)?'作画済み '+drawn+' コマ':items.length?'ネーム含む '+items.length+' コマ':'原稿'
 box.dataset.scope=scope
 box.innerHTML='<div class="row">'+html`<b>${label}　${count}</b>`+alt+toggle+
  (items.length?button('文字切替','textMode'):'')+button('閉じる ×','endRead','','end')+'</div>'+content
 if(sheet.open){unsaved=false;sheet.close()}
 if(!box.open)box.showModal()
 box.scrollTop=0
}
async function exportComic(){
 const list=range(val(sheet.open?'exportScope':'scope'))
 const items=list.flatMap(n=>scene(n).panels)
 if(items.some(p=>!selected(p)))throw Error('未作画のコマがあります。作画指示が公開されないよう出力を止めました。')
 const box=document.createElement('div')
 box.innerHTML=comicBlock(list)
 const urls=new Map()
 for(const img of box.querySelectorAll('img')){
  const src=img.src
  if(!urls.has(src)){
   const response=await fetch(src)
   if(!response.ok)throw Error('画像の読み込みに失敗しました。')
   const blob=await response.blob()
   urls.set(src,await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=()=>rej(r.error);r.readAsDataURL(blob)}))
  }
  img.dataset.index=[...urls.keys()].indexOf(src)
  img.removeAttribute('src')
 }
 const htmlFile='<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc($('workTitle').textContent)+'</title><style>body{margin:0;background:#05070b}*{box-sizing:border-box}button{display:block;margin:20px auto 0;padding:9px 16px;color:#c9dced;background:transparent;border-radius:24px;border:1px solid #486473}'+comicCSS+'</style><body><button onclick="document.querySelector(\'.scrollbook\').classList.toggle(\'silent\')">文字の表示切替</button>'+box.innerHTML+'<script>const pages='+JSON.stringify([...urls.values()])+';for(const im of document.images)im.src=pages[im.dataset.index]<\/script></body></html>'
 download($('workTitle').textContent+'_縦読み.html',htmlFile,'text/html;charset=utf-8')
}
function reviewMarkup(report){
 if(!report)return ''
 const count=report.attempts.length
 const prior=report.previous
 const source=prior?html`<p>比較元　${prior.位置}${prior.間の未作画数?'（間に未作画 '+prior.間の未作画数+' コマ）':''}</p><div class="frame ${prior.cut}"><img loading="lazy" src="${art(prior.image)}" alt="審査時の比較元"></div>`:''
 return '<details><summary>AI 画像レビュー　'+(count===1?'初稿を採用':count+'案目を採用')+'</summary>'+source+
  report.attempts.map((a,i)=>html`<p><b>第${i+1}案　${a.decision==='accept'?'採用':'再作画'}</b>　${a.reason}</p>`+
   (a.supplied?entries(a.supplied).map(([k,v])=>html`<p class="proof">${k}　${v}</p>`).join('')+html`<p>作画の参照　${a.inputs.join(' ／ ') || 'なし'}</p>`:'')+
   (a.direction?html`<p>作画に渡した指示　${a.direction}</p><p>作画の参照　${a.inputs.join(' ／ ') || 'なし'}</p>`:'')+
   (a.inspection?html`<p>絵だけの検品　${a.inspection}</p>`:'')+
   (a.resolution?html`<p>前案の再確認　${a.resolution}</p>`:'')+
   (a.comparison?html`<p>前の絵との比較　${a.comparison}</p>`:'')+
   (a.correction?html`<p>修正指示　${a.correction}</p>`:'')).join('')+'</details>'
}
function zoomImage(id){
 const zoom=$('zoom'),box=$('zoomReview')
 zoom.querySelector('img').src=art(id)
 box.dataset.image=id
 box.textContent=''
 zoom.showModal()
 api('image-review',{image:id}).then(report=>{
  if(box.dataset.image===id)box.innerHTML=reviewMarkup(report)
 }).catch(e=>{if(box.dataset.image===id)box.textContent=e.message})
}
async function handle(op,id,target){
 const i=+id
 switch(op){
  case 'inherit':await inheritPanels(id);break
  case 'consult':{
   const target=page==='cards'&&detail?detail:s.name
   const v=target===s.name?0:revision
   if(v)noteOrigin={id:target,version:v,overlay:false}
   notes(target,v,true);break
  }
  case 'reuse':reuseNote(i);break
  case 'answer':openAnswer(sheet.dataset.thread,i);break
  case 'applyFile':await applyFile(i);break
  case 'retryPicture':
   if(!unsaved||confirm('未保存の手直しを破棄し、元の作画指示で再試行しますか？'))launchFeedback(sheet.dataset.thread,+sheet.dataset.base,'picture',i)
   break
  case 'switchDraft':
   if(id!==s.name)await change('load',{name:id})
   if(matchMedia('(max-width: 1080px)').matches)setRail(false)
   break
  case 'notes':{
   noteOrigin={id,version:sheet.open?selection:revision,overlay:sheet.open,scroll:sheet.scrollTop}
   notes(id,noteOrigin.version);break
  }
  case 'moreNotes':
   if(!unsaved||confirm('未保存の手直しは破棄し、AIの案に指示を追加しますか？'))notes(id,+sheet.dataset.base)
   break
  case 'saveNote':case 'askAI':await sendNote(op,id);break
  case 'proseSettings':proseSettings();break
  case 'comicSettings':comicSettings();break
  case 'saveSettings':await saveSettings(id);break
  case 'materialList':materialList();break
  case 'nextPlan':case 'revise':case 'oneDraw':oneJob(op);break
  case 'compare':compare();break
  case 'replace':case 'retain':await decide(op);break
  case 'quickRead':quickRead();break
  case 'readScope':readComic(id);break
  case 'readScene':readComic('scene:'+id);break
  case 'readRough':readComic($('reader').dataset.scope,id==='1');break
  case 'readingNow':readComic(val('scope'));break
  case 'focusSource':await focusSource(i,target.dataset);break
  case 'toggleRough':showRough=!showRough;renderFlow(true);break
  case 'historyPanels':historyPanels();break
  case 'dismiss':closeSheet();break
  case 'zoom':zoomImage(id);break
  case 'kind':filter=id;filters();results();break
  case 'detail':detail=id;revision=latest(id);display();break
  case 'back':detail='';display();break
  case 'inspect':case 'related':{
   const v=op==='inspect'?+target.dataset.version:latest(id)
   showReference(id,v);break
  }
  case 'jump':sheet.close();await go('cards');detail=id;revision=selection;display();break
  case 'deleteCard':confirmDeleteCard(id);break
  case 'trashList':trashList();break
  case 'trashCard':case 'restoreCard':await moveCard(id,op==='restoreCard');break
  case 'newCard':cardForm('');break
  case 'editCard':cardForm(id);break
  case 'pick':$('uploadImage').click();break
  case 'primary':form.images.unshift(...form.images.splice(i,1));unsaved=true;pictures();break
  case 'unpic':
   for(const [role,image] of entries(form.portraits||{}))if(image===form.images[i])delete form.portraits[role]
   form.images.splice(i,1);unsaved=true;pictures();break
  case 'addLink':readLinks();linkOptions.push(['','']);drawLinks();unsaved=true;break
  case 'unlink':readLinks();linkOptions.splice(i,1);drawLinks();unsaved=true;break
  case 'taskOpen':case 'taskHide':await taskAction(op,id);break
  case 'design':launchDesign(id);break
  case 'saveCard':{
   readCard()
   if(form.candidate){
    delete form.candidate
    if(form.label==='AI候補')form.label='確認済み'
   }
   const pin=$('useNew')?.checked?s.name:''
   const saved=await commit('card',form,editing,pin)
   if(noteOrigin?.overlay){
    noteOrigin.version=latest(saved)
    unsaved=false;closeSheet()
    renderFlow()
   }else{
    noteOrigin=null
    if(page==='cards'){detail=saved;revision=latest(saved)}
    finish()
   }
   msg(pin?'新版を今の場面に反映しました。他の場面は元の版のままです。':'資料庫に保存しました。既存の場面は元の版のままです。');break
  }
  case 'pinOne':{
   const x=clone(scene());x.pins[id]=revision;await saveScene(x);display();msg(x.title+' に v'+revision+' を設定しました');break
  }
  case 'bind':bindingForm();break
  case 'applyPins':await applyPins();break
  case 'style':{
   const image=db().styleImage
   dialog('共通の画風',field('設定画と漫画の全コマに適用','styleText',db().style,6)+
    '<h3>漫画の画風見本</h3><p class="subtle">本編の流れ、これまでの画風、直近の採用コマを優先します。見本は線や塗りの参考に使い、基準画で外見の細部を補います。</p>'+
    (image?gallery([image],false)+'<label><input type="checkbox" id="removeStyle"> 見本を外す</label>':'')+
    '<label for="styleFile">見本を選ぶ</label><input type="file" id="styleFile" accept="image/png,image/jpeg,image/webp">',
    button('保存','saveStyle','','primary'))
   break
  }
  case 'saveStyle':{
   const file=$('styleFile').files[0],text=val('styleText')
   if(file&&$('removeStyle')?.checked)throw Error('見本を選ぶときは「見本を外す」のチェックを外してください。')
   const image=file?await upload(file):$('removeStyle')?.checked?'':db().styleImage||''
   await commit('style',image===(db().styleImage||'')?text:{text,image});finish();break
  }
  case 'meta':metadata(id||s.name);break
  case 'saveMeta':await saveScene({...scene(editing),chapter:val('chapter'),title:val('sceneTitle')},editing);finish();break
  case 'duplicate':{
   const next=prompt('原稿・メモ・参照設定・漫画をコピーします。新しい場面名を入力してください。',scene(id).title)
   if(next?.trim()){
    const copy=await api('duplicate',{revision:library.revision,name:id,title:next})
    await go('write',copy.name);msg('複製を開きました。元の場面はそのままです。')
   }
   break
  }
  case 'createScene':{
   const name=prompt('場面名を入力してください')
   if(name){await change('create',{title:name});await go('write')}
   break
  }
  case 'up':case 'down':{
   const order=library.names.slice(),j=i+(op==='up'?-1:1)
   ;[order[i],order[j]]=[order[j],order[i]]
   await commit('order',order);display();break
  }
  case 'manuscript':await manuscript();break
  case 'open':await go('write',id);break
  case 'comic':await go('panels',id);break
  case 'newPanel':panelForm(-1);break
  case 'editPanel':panelForm(i);break
  case 'editRefs':editRefs(i);break
  case 'browseRefs':showRefPage($('refChoices').dataset.scope===id?'':id);break
  case 'refPage':showRefPage($('refChoices').dataset.scope,i);break
  case 'toggleRef':case 'togglePic':case 'clearRefs':case 'lastRefs':togglePanelRef(op,id);break
  case 'uploadRef':$('refUpload').click();break
  case 'refFiles':{
   const files=[...target.files]
   target.value=''
   if(!files.length)break
   const images=new Set(form.extraImages||[])
   for(const file of files)images.add(await upload(file))
   setPanelRefs(Object.keys(panelPins(form)),[...images]);break
  }
  case 'saveRefs':{
   const x=clone(scene()),p=x.panels[currentPanel]
   if(!p||p.source!==form.source||p.direction!==form.direction)throw Error('対象のコマが変わりました。最新のコマを開いてください。')
   checkPanelRefs(form)
   if(unsaved){
    p.refs=form.refs
    p.refsChosen=true
    saveModes(p,form.portraitModes||{})
    if(form.extraImages?.length)p.extraImages=form.extraImages
    else delete p.extraImages
    await saveScene(x)
   }
   finish();break
  }
  case 'plan':planForm();break
  case 'makePlan':{
   const count=Number(val('amount'))
   if(!Number.isSafeInteger(count)||count<1)throw Error('コマ数は1以上の整数です。')
   launchPlan(count);break
  }
  case 'savePanel':case 'saveTake':{
   if(op==='savePanel'){
    checkPanelRefs(form)
    if(form.source){
     if(val('authorHint'))form.authorHint=val('authorHint')
     else delete form.authorHint
    }
   }
   if(op==='savePanel')Object.assign(form,{direction:val('direction'),caption:val('caption'),place:val('place'),tone:val('tone'),gap:+val('gap'),cut:val('cut')})
   const x=clone(scene())
   // 編集中に届いた画像も残す。
   if(currentPanel>=0){
    const current=x.panels[currentPanel]
    if(!current||current.source!==form.source)throw Error('制作中に対象のコマが変わりました。最新のコマを開いてください。')
    const added=current.takes.slice(originalTakes)
    if(op==='saveTake')delete form.redraw
    if(op==='savePanel'&&added.length){
     form.selected=current.selected
     delete form.redraw
    }
    for(const take of added)if(!form.takes.some(t=>t.image===take.image))form.takes.push(take)
   }
   if(selected(form)){selected(form).cut=form.cut;delete form.revisionPending}
   if(currentPanel<0)x.panels.push(form)
   else x.panels[currentPanel]=form
   await saveScene(x);finish();break
  }
  case 'removePanel':{
   const p=scene().panels[i]
   dialog('コマ '+(i+1)+' を外す','<p>画像ファイルと原稿は残ります。ここではAIを実行しません。</p>'+
    (p.source?'<p>「外して再検討」を選ぶと、次のネーム制作時に原稿と前後の絵を確認し、足りない部分だけを補います。今のまま伝われば追加しません。</p>':'<p>原稿との対応がない手動のコマです。</p>')+
    (queue?'<p>進行中の一括制作は今の処理で停止します。</p>':''),
    button('外すだけ','dropPanel',i)+(p.source?button('外して再検討','recheckPanel',i,'primary'):''))
   sheet.dataset.removeRevision=library.revision
   break
  }
  case 'dropPanel':case 'recheckPanel':{
   if(sheet.dataset.removeRevision!==library.revision)throw Error('編集中に資料やコマが変わりました。対象を開き直してください。')
   const x=clone(scene()),p=x.panels[i]
   if(op==='recheckPanel'){
    const section=x.track.find(g=>g.id===p.source)
    const slot=x.panels.slice(0,i).filter(v=>v.source===p.source).length
    section.recheck??=[]
    section.recheck.push({slot,direction:p.direction,caption:p.caption})
   }
   x.panels.splice(i,1)
   if(s.progress.edit?.affected.includes(i)||s.progress.edit?.insertions)delete x.review
   await saveScene(x)
   if(queue)stopFlow('コマを外したため、一括制作を停止しました。')
   finish();break
  }
  case 'panelUp':case 'panelDown':{
   const x=clone(scene()),j=i+(op==='panelUp'?-1:1)
   ;[x.panels[i],x.panels[j]]=[x.panels[j],x.panels[i]]
   await saveScene(x);display();break
  }
  case 'keepImage':await toggleKeepImage(i);break
  case 'paint':launchPaint(i);break
  case 'sendRedraw':sendRedraw();break
  case 'takes':getTakes(i);break
  case 'take':delete form.redraw;form.selected=i;form.cut=selected(form).cut;unsaved=true;drawTakes();break
  case 'reader':dialog('縦読みで確認',pick('範囲','exportScope',[['one','現在の場面'],['chapter','同じ章の全場面'],['book','全場面']],'one')+'<p class="subtle">試し読みでは作画前の指示も確認できます。HTMLには保存済みの絵と文字だけを書き出します。</p>',button('HTMLに書き出す','export')+button('試し読み','previewComic','','primary'));break
  case 'previewComic':readComic(val('exportScope'));break
  case 'export':await exportComic();break
  case 'textMode':$('reader').querySelector('article').classList.toggle('silent');break
  case 'endRead':$('reader').close();break
  case 'files':{
   for(const file of target.files){
    const image=await upload(file)
    if(form.images){if(!form.images.includes(image))form.images.push(image);pictures()}
    else{delete form.redraw;form.takes.push({image,cut:'full',signature:signature(form)});form.cut='full';form.selected=form.takes.length-1;drawTakes()}
    unsaved=true
   }
   target.value='';break
  }
  case 'tab':await go(id);break
 }
}
async function act(op,id='',target=null){
 if(processing||switching||!library||!s)return
 if(op==='cancelArt'){cancelArt(id);return}
 if(op==='stopFlow'){stopFlow(artRun?.batch?'漫画制作を停止中です。':'漫画制作を停止しました。');return}
 processing=true
 $('msg').textContent=''
 if(sheet.open)$('problem').textContent=''
 try{
  if(page==='write'&&!sheet.open){
   await flush()
  }
  await handle(op,id,target)
  if(sheet.open)$('problem').textContent=''
 }catch(e){
  if(sheet.open){$('problem').textContent=e.message}
  else{$('msg').textContent=e.message;window.scrollTo(0,0)}
 }finally{
  processing=false
 }
}
document.addEventListener('click',e=>{
 const el=e.target.closest('[data-do],[data-page]')
 if(el?.dataset.do==='keepImage')e.preventDefault()
 if(el)act(el.dataset.do||'tab',el.dataset.id||el.dataset.page,el)
})
document.addEventListener('change',e=>{if(e.target.id==='uploadImage')act('files','',e.target);if(e.target.id==='refUpload')act('refFiles','',e.target)})

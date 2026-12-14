'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const test=require('node:test')
const path=require('node:path')
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8')
const source=read('index.html').split('<script>')[1].split('</script>')[0]
 .replace('/*ARCHIVE_JS*/',()=>['library.js','flow.js','desk.js'].map(read).join('\n'))
new vm.Script(source)

function room(){
 const noop=()=>{},elements={}
 const getElementById=id=>elements[id]??={
  value:'',dataset:{},classList:{toggle:noop},setAttribute:noop,querySelector:()=>null,querySelectorAll:()=>[],
  getBoundingClientRect:()=>({bottom:1}),close(){this.open=false},showModal(){this.open=true},focus:noop,scrollIntoView:noop
 }
 const page={insertAdjacentHTML:noop}
 const context=vm.createContext({
  document:{getElementById,head:page,body:page,addEventListener:noop},
  matchMedia:()=>({matches:false}),confirm:()=>true,window:{},setTimeout,clearTimeout
 })
 const run=code=>vm.runInContext(code,context)
 run(source.split('if(document.documentElement.dataset.free')[0])
 run(`
  s={name:'a',version:1,progress:{missing:[0]}}
  library={revision:1,redrawNotes:true,portraitRules:[['body','遠景'],['face','アップ']],db:{
   cards:{p:[{title:'ユウ',kind:'人物',images:['B','F'],portraits:{face:'F',body:'B'}}]},
   scenes:{a:{title:'冒頭',pins:{p:1},panels:Array.from({length:6},()=>({...newPanel(),refs:['p'],direction:'アップ'}))}}
  }}
  const calls=[]
  wake=renderFlow=()=>{}
  syncAfterTask=async()=>{}
  saveScene=async(x,n=s.name)=>{db().scenes[n]=x;library.revision++}
 `)
 return run
}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

test('作画を順番に保存し、取消・固定・失敗の後も次の依頼を実行する',async()=>{
 const run=room()
 run(`
  let release
  api=async(path,data)=>{
   calls.push([path,data.index,data.revision])
   if(data.index===0)await new Promise(resolve=>release=resolve)
   if(data.index===3)throw Error('失敗')
   return {image:'絵'+data.index}
  }
  scene().panels[2].takes=[{image:'前の絵'}]
  for(let i=0;i<5;i++){launchPaint(i);if(i===2)sendRedraw()}
 `)
 await tick()
 assert.equal(run('calls.length'),1)
 assert.match(run("$('jobs').innerHTML"),/作画待ち 4 番目/)
 run("act('cancelArt','2');scene().panels[2].keepImage=true;release()")
 await tick()
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['draw',0,1],['draw',3,2],['draw',4,2]]))
 assert.equal(run("scene().panels[4].takes[0].image"),'絵4')
 assert.match(run("tasks.get('2').result"),/取り消し/)
 assert.match(run("tasks.get('3').error"),/固定/)
 assert.equal(run("tasks.get('4').error"),'失敗')
 assert.equal(run('pendingWork()'),false)
})

test('一括作画後に元の場面の最新版で描き直す',async()=>{
 const run=room()
 run(`
  inFlight='draw'
  api=async(path,data)=>{calls.push([path,data.name,data.version,data.revision]);return {version:9}}
  scene().panels[0].takes=[{image:'前の絵'}]
  launchPaint(0);sendRedraw()
  s.name='b';library.revision=4
 `)
 await tick()
 assert.equal(run('calls.length'),0)
 run("inFlight='';nextArt()")
 await tick()
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['load','a',null,null],['produce','a',9,4]]))
 assert.equal(run('pendingWork()'),false)
})

test('人物の自動・手動指定、上限、保存と解除',async()=>{
 const run=room()
 run("form=clone(scene().panels[0]);currentPanel=0;finish=()=>{};renderRefChoices()")
 assert.match(run("$('chosenRefs').innerHTML"),/自動 · 顔/)
 assert.equal(run("[...refImages(form)].join()"),'F')
 run("form.direction='遠景'")
 assert.equal(run("[...refImages(form)].join()"),'B')
 run("form.direction='立ち姿';form.extraImages=['1','2','3','4','5','6','7']")
 assert.equal(run("refImages(form).size"),8)
 assert.equal(run("refImages(form).has('B')"),false)
 run("saveModes(form,{p:'both'})")
 assert.throws(()=>run("checkPanelRefs(form)"),/8枚/)
 run("form.direction='アップ';delete form.extraImages;unsaved=true")
 await run("handle('saveRefs','')")
 assert.equal(run("refImages(scene().panels[0]).size"),2)
 run("togglePanelRef('toggleRef','p')")
 assert.equal(run("form.portraitModes"),undefined)
})

test('顔の結果を全身の基準に渡し、保存前の案を保持する',async()=>{
 const run=room()
 run(`
  form=clone(card('p'));editing='p'
  $('cTitle').value='ユウ';$('cKind').value='人物'
  pictures()
  api=async(path,data)=>{calls.push([data.portraitRole,data.baseImage]);return {image:'新'+data.portraitRole}}
  launchDesign('both')
 `)
 await tick()
 assert.match(run("$('pictures').innerHTML"),/全身の基準画/)
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['face','F'],['body','新face']]))
 assert.equal(run('pendingWork()'),true)
 assert.equal(run("card('p').portraits.face"),'F')
})

test('基準画の候補は開くまで読み込まず、選択とページを維持する',async()=>{
 const run=room()
 run(`
  form=clone(scene().panels[0])
  library.panelImages=true
  for(let i=0;i<40;i++){
   db().cards['c'+i]=[{title:'資料'+i,images:['A'+i,'B'+i]}]
   scene().pins['c'+i]=1
  }
  db().cards.other=[{title:'別の場面',images:Array.from({length:1000},(_,i)=>'C'+i)}]
  sheet.querySelector=()=>({})
  initRefPicker()
 `)
 const tiles=()=>run("$('refChoices').innerHTML||''")
 const count=()=>tiles().split('class="refTile').length-1
 assert.equal(count(),0)
 assert.match(run("$('chosenRefs').innerHTML"),/\/thumb\/.*\/F"/)
 await run("handle('browseRefs','scene')")
 assert.equal(count(),8)
 assert.equal(run("$('refRange').textContent"),'1〜8 / 41 件')
 assert.doesNotMatch(tiles(),/\/art\//)
 await run("handle('refPage','1')")
 const page=tiles()
 run("togglePanelRef('toggleRef','c8');form.direction='遠景';renderRefChoices()")
 assert.equal(tiles(),page)
 assert.match(run("$('chosenRefs').innerHTML"),/資料8/)
 await run("handle('browseRefs','images')")
 assert.equal(count(),8)
 assert.equal(run("$('refRange').textContent"),'1〜8 / 1041 件')
 await run("handle('refPage','130')")
 assert.equal(count(),1)
 assert.match(tiles(),/C999/)
 run("$('searchRefs').value='資料39';showRefPage('')")
 assert.equal(count(),2)
 assert.match(tiles(),/A39/)
 assert.match(tiles(),/B39/)
 run("$('searchRefs').value='';showRefPage('')")
 assert.equal(count(),0)
 assert.equal(run("form.refs.includes('c8')"),true)
})

test('コマを外す時点ではAIを実行せず、選んだときだけ再検討を記録する',async()=>{
 for(const op of ['dropPanel','recheckPanel']){
  const run=room()
  run(`
   const x=scene()
   x.track=[{id:'雨',lines:['雨が降る。']}]
   for(const p of x.panels)p.source='雨'
   s.progress.edit=null
   sheet.showModal=()=>{sheet.open=true}
   finish=()=>{}
   api=async()=>{throw Error('削除時にAIを起動しない')}
  `)
  await run("handle('removePanel','2')")
  assert.match(run('sheet.innerHTML'),/外して再検討/)
  await run("handle('"+op+"','2')")
  assert.equal(run("scene().panels.length"),5)
  assert.equal(run("scene().track[0].recheck?.[0].slot"),op==='dropPanel'?undefined:2)
  assert.equal(run("pendingWork()"),false)
 }
})

test('外した箇所の確認で追加なしの案と再検討の取り消しを表示する',()=>{
 const run=room()
 run(`
  scene().track=[{id:'雨',lines:['雨。'],recheck:[{direction:'雨の路地'}]}]
  scene().review={positions:[],panels:[]}
  s.progress={ready:true,edit:{insertions:[0],first:0,offset:0,lines:['雨。'],key:'提案'}}
  sheet.showModal=()=>{sheet.open=true}
  compare()
 `)
 assert.match(run("sheet.innerHTML"),/追加はありません/)
 assert.match(run("sheet.innerHTML"),/外したままにする/)
 assert.doesNotMatch(run("sheet.innerHTML"),/追加を反映/)
})

test('描き直しは確定時にだけ依頼し、コマごとのコメントを待機中も保持する',async()=>{
 const run=room()
 run(`
  inFlight='draw'
  api=async(path,data)=>{calls.push([data.index,data.redrawNote]);return {}}
  scene().panels[0].takes=[{image:'旧画',redrawNote:'<前回>'}]
  scene().panels[1].takes=[{image:'別の絵'}]
  launchPaint(0)
 `)
 assert.equal(run('tasks.size'),0)
 assert.match(run('sheet.innerHTML'),/指示・コメント履歴/)
 assert.match(run('sheet.innerHTML'),/&lt;前回&gt;/)
 assert.doesNotMatch(run('sheet.innerHTML'),/<前回>/)
 run("closeSheet();launchPaint(0);$('redrawNote').value=' 目元は維持 '")
 await run("handle('sendRedraw','')")
 run("launchPaint(1);$('redrawNote').value='窓の外を暗く';sendRedraw();$('redrawNote').value='後の入力'")
 assert.equal(run('calls.length'),0)
 run("inFlight='';nextArt()")
 await tick()
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([[0,'目元は維持'],[1,'窓の外を暗く']]))
 assert.equal(run('pendingWork()'),false)
})

test('指示入り描き直しの誤送信を防ぎ、変換中の決定は送信しない',async()=>{
 const run=room()
 run(`
  scene().panels[0].takes=[{image:'元の絵'}]
  launchPaint(0)
  const input=$('redrawNote')
  input.value='目線を上げる'
  input.onkeydown({key:'Enter',metaKey:true,isComposing:true})
  library.redrawNotes=false
 `)
 assert.throws(()=>run('sendRedraw()'),/未送信/)
 run("library.redrawNotes=true;scene().panels[0].caption='修正'")
 assert.throws(()=>run('sendRedraw()'),/対象のコマ/)
 assert.equal(run('tasks.size'),0)
 run(`
  scene().panels[0].caption=''
  inFlight='draw'
  input.onkeydown({key:'Enter',metaKey:true,preventDefault(){},stopPropagation(){calls.push('伝播停止')}})
 `)
 await tick()
 assert.equal(run('tasks.size'),1)
 assert.equal(run('calls[0]'),'伝播停止')
 run("cancelArt('1')")
 await tick()
 assert.equal(run('pendingWork()'),false)
})

test('作画レビューは拡大時に案ごとに表示し、未審査の画像に採用表示を出さない',()=>{
 const run=room()
 assert.equal(run('reviewMarkup(null)'),'')
 const html=run(`reviewMarkup({attempts:[
  {decision:'retry',reason:'手の重なり',correction:'<位置を修正>'},
  {decision:'accept',reason:'指先が自然',correction:'',direction:'<手を伸ばす>',inputs:['画風見本'],inspection:'五指',resolution:'親指の付け根'}
 ]})`)
 assert.match(html,/2案目を採用/)
 assert.match(html,/手の重なり/)
 assert.match(html,/指先が自然/)
 assert.match(html,/&lt;手を伸ばす&gt;/)
 assert.match(html,/画風見本/)
 assert.match(html,/五指/)
 assert.match(html,/親指の付け根/)
 assert.match(html,/&lt;位置を修正&gt;/)
})

test('審査時の比較元と位置の変化、直近のキャッシュ実績を確認できる',()=>{
 const run=room()
 run("library.astraUsage={kind:'文章',cached:13184}")
 assert.match(run('usageText()'),/13,184/)
 run("library.astraUsage={kind:'作画',cached:0}")
 assert.match(run('usageText()'),/0 トークン/)
 const markup=run(`reviewMarkup({previous:{image:'before',位置:'第7コマ',cut:'middle'},attempts:[
  {decision:'accept',reason:'自然',comparison:'目の位置が同じ'}
 ]})`)
 assert.match(markup,/第7コマ/)
 assert.match(markup,/frame middle/)
 assert.match(markup,/目の位置が同じ/)
})

test('原稿から直接描いたコマの入力と参照を安全に表示する',()=>{
 const run=room()
 const html=run(`reviewMarkup({attempts:[{decision:'accept',reason:'自然',inputs:['冒頭'],supplied:{原稿:'<右手>',今回の瞬間:'1/2　帽子へ'}}]})`)
 assert.match(html,/&lt;右手&gt;/)
 assert.match(html,/帽子へ/)
 assert.match(html,/冒頭/)
})

test('単独作画と一括制作の停止は対象の作画IDだけに届く',async()=>{
 const run=room()
 run(`
  post=async (path,data)=>{calls.push([path,data.artId]);return {active:true}}
  let end=watchArt('one',false)
 `)
 await run('stopDrawing()')
 await run('stopDrawing()')
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['art-stop','one']]))
 run("end();queue={};end=watchArt('batch',true);stopFlow()")
 await tick()
 assert.equal(run('queue'),null)
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['art-stop','one'],['art-stop','batch']]))
 run('end()')
 assert.equal(run("$('artProgress').hidden"),true)
})

test('再読み込みは同じ制作IDに再接続し、待機中のコマは順番を維持する',async()=>{
 const run=room()
 run(`
  const saved=new Map()
  const sessionStorage={setItem:(k,v)=>saved.set(k,v),getItem:k=>saved.get(k),removeItem:k=>saved.delete(k)}
  const performance={getEntriesByType:()=>[{type:'reload'}]}
  restoringSession=false
  queue={name:'a',level:'main',batch:{draft:'本文'},state:{progress:{missing:[1]}}}
  activeJobs.set('start',{artId:'start',flow:true,mode:'draw',path:'produce',batch:true})
  artQueue.push({task:{waiting:{type:'redraw',name:'a',i:3,p:{},note:'表情'}}})
  window.onpagehide()
  queue=null;artQueue.length=0;activeJobs.clear()
  change=async(path,data)=>calls.push(['読込',data.name])
  executeJob=async(mode,restore)=>calls.push([mode,restore.artId])
  startRedraw=(name,i,p,note)=>calls.push([name,i,note])
 `)
 await run('restoreSession()')
 assert.equal(run('queue.level'),'main')
 assert.equal(run('JSON.stringify(calls)'),JSON.stringify([['読込','a'],['draw','start'],['a',3,'表情']]))
 run(`calls.length=0;post=async(path,data)=>{calls.push(path);return {active:false,result:{image:'保存済み'}}}`)
 assert.equal((await run("api('produce',{}, {artId:'start',mode:'draw',batch:true})")).image,'保存済み')
 await tick()
 assert.equal(run("calls.join(',')"),'job-wait,job-received')
})

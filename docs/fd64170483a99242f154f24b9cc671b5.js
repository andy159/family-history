const utf8=new TextEncoder()
async function derive(password,salt,usage=['decrypt']){
  const secret=await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({
    name:'PBKDF2',salt:utf8.encode(salt),iterations:600000,hash:'SHA-256'
  },secret,{name:'AES-GCM',length:256},false,usage)
}

async function openFile(key,name,bytes){
  return crypto.subtle.decrypt({
    name:'AES-GCM',iv:bytes.subarray(0,12),additionalData:utf8.encode(name)
  },key,bytes.subarray(12))
}

const {archive,salt}=document.documentElement.dataset
const form=document.querySelector('form')
const pass=document.querySelector('#pass')
const remember=document.querySelector('#remember')
const message=document.querySelector('#message')
const enter=form.querySelector('[type=submit]')
const reveal=document.querySelector('#reveal')
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('archive-lock-'+location.pathname):null
reveal.onclick=()=>{
  pass.type=pass.type==='password'?'text':'password'
  reveal.textContent=pass.type==='password'?'Show':'Hide'
}

// A remembered device keeps only a non-exportable key. The password never leaves this page.
async function device(action,record){
  const db=await new Promise((resolve,reject)=>{
    const request=indexedDB.open('family-archive-'+location.pathname,1)
    request.onupgradeneeded=()=>request.result.createObjectStore('keys')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=request.onblocked=()=>reject(new Error('Device storage unavailable'))
  })
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('keys',action==='get'?'readonly':'readwrite')
      const store=tx.objectStore('keys')
      const request=action==='put'?store.put(record,'current'):store[action]('current')
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(tx.error)
    })
  }finally{db.close()}
}

async function fetchBytes(file){
  const response=await fetch(file)
  if(!response.ok)throw Error('File unavailable')
  return new Uint8Array(await response.arrayBuffer())
}
function unpack(bytes){
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')))
}

// Keep the same markup for the offline copy. Online, resolve media from the
// encrypted catalogue only when it is visible, and release URLs after navigation.
function connectMedia(key,files){
  const blobs=new Map()
  const attached=new WeakMap()
  async function load(path){
    const encrypted=await fetchBytes(files[path])
    const raw=await openFile(key,path,encrypted)
    const type=path.endsWith('.pdf')?'application/pdf':path.endsWith('.png')?'image/png':'image/jpeg'
    return URL.createObjectURL(new Blob([await unpack(raw).arrayBuffer()],{type}))
  }
  async function mount(el){
    const path=el.dataset.archiveFile
    if(!Object.hasOwn(files,path)||attached.has(el)||!el.isConnected)return
    let item=blobs.get(path)
    if(!item){
      item={url:load(path),users:0}
      blobs.set(path,item)
    }
    item.users++
    attached.set(el,item)
    try{
      const url=await item.url
      if(el.isConnected&&attached.get(el)===item)el.setAttribute(el.localName==='img'?'src':'href',url)
    }catch{
      el.setAttribute('title','Could not open this file. Please reload and try again.')
      if(el.localName==='a')el.textContent+=' (unavailable)'
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries)if(entry.isIntersecting){
      observer.unobserve(entry.target)
      mount(entry.target)
    }
  },{rootMargin:'350px'})
  function attach(el){
    if(!el.isConnected)return
    if(el.localName==='a'){
      const path=el.getAttribute('href')
      if(!Object.hasOwn(files,path))return
      el.dataset.archiveFile=path
      el.removeAttribute('href')
      mount(el)
    }else if(el.closest('dialog')||el.loading==='eager')mount(el)
    else observer.observe(el)
  }
  function detach(el){
    observer.unobserve(el)
    const item=attached.get(el)
    if(!item)return
    attached.delete(el)
    if(--item.users===0){
      blobs.delete(el.dataset.archiveFile)
      item.url.then(url=>URL.revokeObjectURL(url),()=>{})
    }
  }
  function visit(nodes,fn){
    const selector='[data-archive-file],a[href]'
    for(const node of nodes)if(node.nodeType===1){
      if(node.matches(selector))fn(node)
      node.querySelectorAll(selector).forEach(fn)
    }
  }
  new MutationObserver(changes=>{
    for(const change of changes){
      visit(change.removedNodes,detach)
      visit(change.addedNodes,attach)
    }
  }).observe(document.body,{childList:true,subtree:true})
}

async function lock(){
  document.body.replaceChildren()
  await device('delete').catch(()=>{})
  channel?.postMessage("lock")
  location.reload()
}
function display(key,{body,css,js,files}){
  document.title='Family Archive'
  document.querySelector('#welcome').textContent=css+`
    .archiveActions{display:flex;gap:10px;align-items:center}
    #lockArchive{display:grid;place-items:center;width:40px;height:40px;border-radius:50%;border:1px solid #d4d7cb;background:#faf9f4;color:#254d40}
    #lockArchive:hover{background:#edece0}
    @media(min-width:761px) and (max-width:1439px){
      header #search{width:40px;justify-content:center;padding:0}
      header #search span,header #search kbd{display:none}
      header nav{position:static;transform:none;gap:clamp(9px,1.4vw,20px)}
    }
    @media(max-width:350px){header .brand{font-size:1.1rem}.archiveActions{gap:4px}}
    @media(max-height:520px){.onTree .archiveActions{order:2}}
  `
  document.body.innerHTML=body
  const search=document.querySelector('#search')
  const actions=document.createElement('div')
  actions.className='archiveActions'
  search.replaceWith(actions)
  actions.append(search)
  const button=document.createElement('button')
  button.id='lockArchive'
  button.title='Lock archive and forget this device'
  button.setAttribute('aria-label',button.title)
  button.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>'
  button.onclick=lock
  actions.append(button)
  if(channel)channel.onmessage=()=>{document.body.replaceChildren();location.reload()}
  window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
  connectMedia(key,files)
  const script=document.createElement('script')
  script.textContent=js
  document.body.append(script)
  script.remove()
}

let payload
async function unlock(saved){
  enter.disabled=true
  enter.textContent='Opening…'
  message.textContent=''
  try{
    const key=saved?.key??await derive(pass.value.trim(),salt)
    payload??=await fetchBytes(archive)
    const content=await openFile(key,'archive',payload)
    const app=await unpack(content).json()
    if(!saved&&remember.checked){
      await device('put',{key,salt,expires:Date.now()+30*86400000}).catch(()=>{
        alert('This browser cannot remember your device. You can still open the archive with your password.')
      })
    }
    pass.value=''
    display(key,app)
  }catch(error){
    if(saved)await device('delete').catch(()=>{})
    if(error.name==='OperationError'){
      message.textContent=saved?'Please enter the family password again.':'That password didn’t work. Please try again.'
      pass.select()
    }else{
      message.textContent='Could not open the archive. Reload this page and try again.'
      console.error(error)
    }
  }finally{
    enter.disabled=false
    enter.textContent='Open archive'
  }
}
form.onsubmit=e=>{e.preventDefault();if(!enter.disabled)unlock()}
if(!window.crypto?.subtle||!window.DecompressionStream){
  message.textContent='Please open the secure link in a recent version of Safari, Chrome, Edge or Firefox.'
}else{
  const saved=await device('get').catch(()=>null)
  if(saved?.salt===salt&&saved.expires>Date.now())await unlock(saved)
  else{
    if(saved)await device('delete').catch(()=>{})
    enter.disabled=false
  }
}

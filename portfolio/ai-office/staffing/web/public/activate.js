const ticket=location.hash.slice(1)
history.replaceState(null,'',location.pathname)
const form=document.querySelector('form'), result=document.querySelector('#result')
const button=form.querySelector('button'), input=form.querySelector('input')
if(/^[a-f0-9]{64}$/.test(ticket)){
 form.hidden=false
 result.textContent=''
}
form.onsubmit=async event=>{
 event.preventDefault()
 if(button.disabled)return
 button.disabled=true
 result.textContent='Checking your code…'
 try{
  const response=await fetch('https://szalpqiidotcpkvzawuz.supabase.co/functions/v1/staffing/activate',{
   method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
   body:JSON.stringify({ticket,code:input.value}),signal:AbortSignal.timeout(25000)
  })
  const data=await response.json()
  if(response.ok&&data.message){
   form.hidden=true
   document.querySelector('#hint').hidden=true
   document.querySelector('h1').textContent='Mailbox verified'
   result.textContent=data.message+' You can close this tab.'
  }else{
   result.textContent=data.error||'Could not verify the mailbox.'
   if(response.status===403)form.hidden=true
  }
 }catch{result.textContent='Could not confirm verification. Check your connection and try again.'}
 finally{input.value='';button.disabled=false}
}

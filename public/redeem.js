const byId=id=>document.getElementById(id);
const coupon=new URL(location.href).searchParams.get('coupon');
const form=byId('staff-redemption');
const input=byId('staff-pin');
const label=byId('redemption-status');
let busy=false,finished=false;
function dots(){form.querySelectorAll('.pin-dots i').forEach((dot,i)=>dot.classList.toggle('filled-dot',i<input.value.length));}
function disable(value){input.disabled=value;form.querySelectorAll('button').forEach(button=>{button.disabled=value;});form.setAttribute('aria-busy',String(value));}
function terminal(status){
  finished=true;input.value='';dots();form.hidden=true;
  document.body.classList.toggle('redemption-success',status==='success');
  document.body.classList.toggle('redemption-unavailable',status!=='success');
  byId('redeemed-check').hidden=status!=='success';
  label.textContent=status==='success'?'Redeemed':status==='redeemed'?'Already redeemed':status==='expired'?'Expired':'Reward unavailable';
}
async function load(){
  try{
    const response=await fetch('/api/redeem?coupon='+encodeURIComponent(coupon||''));
    const result=await response.json();
    if(busy||finished)return;
    if(!response.ok){terminal('unavailable');return;}
    if(result.status!=='valid')terminal(result.status);
  }catch{ /* The PIN submission still validates the reward if this check fails. */ }
}
function changed(){
  input.value=input.value.replace(/[^0-9]/g,'').slice(0,4);dots();
  if(input.value.length===4&&!busy&&!finished)form.requestSubmit();
}
input.addEventListener('input',changed);
form.querySelectorAll('[data-digit]').forEach(button=>button.addEventListener('click',()=>{
  if(busy||finished)return;
  input.value+=button.dataset.digit;changed();
}));
byId('pin-delete').addEventListener('click',()=>{if(!busy&&!finished){input.value=input.value.slice(0,-1);dots();}});
form.addEventListener('submit',async event=>{
  event.preventDefault();if(busy||finished||input.value.length!==4)return;
  busy=true;disable(true);const pin=input.value;
  try{
    const response=await fetch('/api/redeem',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({coupon,pin})});
    const result=await response.json();
    if(response.ok&&result.status==='redeemed'){terminal('success');return;}
    if(response.status===409){terminal(result.error?.includes('already')?'redeemed':'expired');return;}
    if(response.status===404||response.status===400){terminal('unavailable');return;}
    label.textContent=response.status===429?'Try again later':'Try again';
    form.classList.remove('pin-error');void form.offsetWidth;form.classList.add('pin-error');
  }catch{label.textContent='Try again';}
  finally{input.value='';dots();busy=false;if(!finished)disable(false);}
});
if(!coupon)terminal('unavailable');else load();

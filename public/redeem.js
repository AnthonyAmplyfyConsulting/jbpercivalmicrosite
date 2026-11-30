const byId=id=>document.getElementById(id);
const coupon=new URL(location.href).searchParams.get('coupon');
const form=byId('staff-redemption');
async function load(){
  try {
    const response=await fetch('/api/redeem?coupon='+encodeURIComponent(coupon || ''));
    const result=await response.json();
    if(!response.ok) throw new Error(result.error);
    byId('redemption-reward').textContent=result.reward.title;
    byId('redemption-detail').textContent=result.reward.detail;
    byId('redemption-expiry').textContent='Valid until '+new Date(result.expiresAt).toLocaleDateString('en-US',{dateStyle:'medium'});
    byId('redemption-status').textContent=result.status==='valid'?'Show this reward to your bartender.':result.status==='redeemed'?'This reward has already been redeemed.':'This reward has expired.';
    form.hidden=result.status!=='valid';
  } catch(error){byId('redemption-reward').textContent='Reward unavailable';byId('redemption-status').textContent=error.message;form.hidden=true;}
}
form.addEventListener('submit',async event=>{
  event.preventDefault();
  const button=form.querySelector('button');if(button.disabled)return;button.disabled=true;
  try {
    const response=await fetch('/api/redeem',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({coupon,pin:byId('staff-pin').value})});
    byId('staff-pin').value='';
    const result=await response.json();if(!response.ok)throw new Error(result.error);
    form.hidden=true;byId('redemption-status').textContent='Redeemed. Cheers from J.B. Percival Co.';
  }catch(error){byId('redemption-status').textContent=error.message;}
  finally{button.disabled=false;}
});
load();

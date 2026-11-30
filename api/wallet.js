// Pass issuance and the redemption service are the next integration phase.
// Do not record a wallet request or claim a pass was saved before delivery exists.
export default {
  fetch() {
    return Response.json({error:'Wallet saving is coming soon. Your details are saved.'}, {
      status:501,headers:{'cache-control':'no-store'}
    });
  }
};

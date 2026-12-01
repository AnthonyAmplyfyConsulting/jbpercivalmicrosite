/** Deploy as a web app executing as the sheet owner. Store WEBHOOK_SECRET in
 * Script Properties. Only the server knows this secret; never ship it to the browser.
 */
const SPREADSHEET_ID = '1PyRmuGcBvvKyXtDJOcXeDAkrVJu0gdWkLJ8v9HoLtZI';
function doPost(e) {
  const output = value => ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const data = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET');
    if (!secret || data.secret !== secret) return output({ok:false});
    if (!['guest','wallet-request'].includes(data.action) || !/^\+1[2-9]\d{2}[2-9]\d{6}$/.test(data.phone)) return output({ok:false});
    lock.waitLock(20000); locked = true;
    const book = SpreadsheetApp.openById(SPREADSHEET_ID);
    const sheet = book.getSheetByName('Guests');
    const count = sheet.getLastRow() - 1;
    const phones = count > 0 ? sheet.getRange(2,1,count,1).getDisplayValues().flat() : [];
    const index = phones.indexOf(data.phone);
    const row = index < 0 ? sheet.getLastRow()+1 : index+2;
    // Prefix text with an apostrophe so spreadsheet formulas cannot be injected.
    const text = value => "'" + String(value || '').slice(0,250);
    if (data.action === 'guest') {
      if (typeof data.smsConsent !== 'boolean' || !['Vinyl Night','House Happy Hour','Karaoke','Other'].includes(data.event)) return output({ok:false});
      const previous = index < 0 ? Array(12).fill('') : sheet.getRange(row,1,1,12).getValues()[0];
      const now = new Date();
      sheet.getRange(row,1,1,12).setValues([[
        text(data.phone),text(data.name),text(data.event),data.smsConsent,now,
        previous[5] || now,previous[6] || '',Number(previous[7]) || 0,
        Number(previous[8]) || 0,text(data.reward),text(data.handId),text(data.consentVersion)
      ]]);
      sheet.getRange(row,5,1,3).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    } else {
      // Call only after a signed pass/download URL has been successfully issued.
      // Counts measure issuance requests, not proof of a save inside Wallet.
      if (index < 0 || !['apple','google'].includes(data.platform) || !/^[a-f0-9-]{36}$/.test(data.requestId)) return output({ok:false});
      let ledger = book.getSheetByName('WalletEvents');
      if (!ledger) {
        ledger = book.insertSheet('WalletEvents');
        ledger.appendRow(['Request ID','Phone','Platform','Hand ID','Requested at']);
        ledger.hideSheet();
      }
      const n = ledger.getLastRow()-1;
      const records = n > 0 ? ledger.getRange(2,1,n,5).getValues() : [];
      // Sheets may coerce older +1 phone values to numbers. Normalize both
      // historical rows and new text rows before matching the guest identity.
      const phoneText = value => '+' + String(value).replace(/\D/g,'');
      if (!records.some(record => record[0] === data.requestId)) {
        const record = [data.requestId,data.phone,data.platform,data.handId,new Date()];
        ledger.appendRow([record[0],text(record[1]),record[2],record[3],record[4]]); records.push(record);
      }
      // Recompute from the ledger so retrying after a partial failure never
      // increments twice, and concurrent requests are serialized by the lock.
      const guestEvents = records.filter(record => phoneText(record[1]) === data.phone);
      const latest = guestEvents[guestEvents.length-1];
      sheet.getRange(row,7,1,3).setValues([[
        latest[4],guestEvents.filter(record=>record[2]==='apple').length,
        guestEvents.filter(record=>record[2]==='google').length
      ]]);
      sheet.getRange(row,7).setNumberFormat('yyyy-mm-dd hh:mm:ss');
      sheet.getRange(row,10,1,2).setValues([[text(data.reward),text(data.handId)]]);
    }
    SpreadsheetApp.flush();
    return output({ok:true});
  } catch(error) {
    return output({ok:false});
  } finally { if (locked) lock.releaseLock(); }
}

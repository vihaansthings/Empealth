const sessions = new Map();
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const formats = {email:'Email draft', call:'Call script', doctor:'What to say to your doctor'};

export function attachProcedureInquiry(dialog, procedure, zip) {
  const root = document.createElement('section');
  root.id = 'procedure-inquiry';
  root.className = 'procedure-inquiry';
  dialog.querySelector('#modal-body').append(root);
  const key = `${zip}:${procedure.procedure_code}`;
  let drafts = sessions.get(key), channel = 'email', consent = false, pending = null, error = '', notice = '';
  const current = () => dialog.open && dialog.querySelector('#procedure-inquiry') === root;
  function cancel() { pending?.abort(); pending = null; }
  dialog.addEventListener('cancel', cancel);
  dialog.addEventListener('close', () => {cancel();dialog.removeEventListener('cancel',cancel);}, {once:true});

  function render() {
    root.innerHTML = `<h3>Ask before you book</h3><p>Get an email, a phone script, and a short note to say to your doctor about ${escape(procedure.consumer_label)}. Ask about availability, the full cost, and extra fees.</p>
      <label class="ai-consent"><input id="procedure-consent" type="checkbox" ${consent?'checked':''} ${pending?'disabled':''}> Allow this procedure and ZIP ${escape(zip)} to be sent to OpenAI to write these drafts. Your uploaded bills and personal details are not included.</label>
      <div class="ai-actions"><button id="procedure-generate" class="button primary" ${pending?'disabled':''}>${pending?'Writing your drafts…':drafts?'Regenerate procedure drafts':'Email draft to ask hospital'}</button>${pending?'<button id="procedure-cancel" class="button secondary">Cancel</button>':''}</div>
      <p class="small-note">${drafts?'Regenerating replaces edits in all three drafts. ':''}Nothing is sent automatically. Drafts stay for this page session; copy or download them before leaving.</p>
      <p id="procedure-status" role="status" aria-live="polite" ${error?'class="ai-error"':''}>${escape(error || notice)}</p>
      ${drafts?`<div class="procedure-drafts"><h3>Questions for ${escape(procedure.consumer_label)}</h3><p>${escape(procedure.code_system)} ${escape(procedure.procedure_code)} · ZIP ${escape(zip)} · AI-generated · Editable</p>
        <div class="segmented" role="group" aria-label="Procedure draft format">${Object.entries(formats).map(([id,label])=>`<button data-procedure-format="${id}" aria-pressed="${channel===id}" class="${channel===id?'selected':''}">${label}</button>`).join('')}</div>
        <label for="procedure-draft-text">${formats[channel]}</label><textarea id="procedure-draft-text" spellcheck="true" ${pending?'disabled':''}>${escape(drafts[channel])}</textarea>
        <div class="ai-actions"><button id="procedure-copy" class="button primary">Copy ${channel==='doctor'?'doctor note':channel==='call'?'call script':'email'}</button><button id="procedure-download" class="button secondary">Download draft</button></div>
        <p class="small-note">Check the wording before sharing. The provider must confirm availability, coding and fees; your insurer must confirm coverage. Discuss clinical questions with your doctor.</p></div>`:''}`;
    root.querySelector('#procedure-consent').onchange = event => {consent=event.target.checked;error='';root.querySelector('#procedure-status').textContent='';};
    root.querySelector('#procedure-generate').onclick = generate;
    const cancelButton = root.querySelector('#procedure-cancel');
    if(cancelButton) cancelButton.onclick = () => {cancel();notice='Draft generation canceled. You can try again.';render();};
    root.querySelectorAll('[data-procedure-format]').forEach(button => button.onclick = () => {channel=button.dataset.procedureFormat;render();root.querySelector(`[data-procedure-format="${channel}"]`).focus();});
    const editor = root.querySelector('#procedure-draft-text');
    if(editor) {
      editor.oninput = () => {drafts[channel]=editor.value;sessions.set(key,drafts);};
      root.querySelector('#procedure-copy').onclick = async () => {
        try {await navigator.clipboard.writeText(editor.value);if(current())root.querySelector('#procedure-status').textContent='Draft copied. Paste it into your email or notes.';}
        catch {if(current()){root.querySelector('#procedure-status').textContent='Select and copy the draft text below.';editor.focus();editor.select();}}
      };
      root.querySelector('#procedure-download').onclick = () => {
        const url=URL.createObjectURL(new Blob([editor.value],{type:'text/plain'})), link=document.createElement('a');
        link.href=url;link.download=`empealth-${procedure.procedure_code}-${channel}.txt`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      };
    }
  }

  async function generate() {
    if(pending)return;
    if(!consent){error='Check the consent box above, then select Email draft to ask hospital to generate all three drafts.';render();root.querySelector('#procedure-consent').focus();return;}
    const request = new AbortController();pending=request;error='';notice='';render();
    const timer = setTimeout(()=>request.abort(),55000);
    try {
      const response = await fetch('/api/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'procedure-inquiry',code:procedure.procedure_code,zip}),signal:request.signal});
      let result;try{result=await response.json();}catch{throw new Error('AI drafts are unavailable on this host. Please try again.');}
      if(!response.ok)throw new Error(result.error || 'Could not write the drafts. Please try again.');
      if(!['emailSubject','emailBody','callScript','doctorNote'].every(field=>typeof result[field]==='string'&&result[field].trim()))throw new Error('AI returned incomplete drafts. Please try again.');
      if(pending!==request||!current())return;
      drafts={email:`Subject: ${result.emailSubject}\n\n${result.emailBody}`,call:result.callScript,doctor:result.doctorNote};
      sessions.set(key,drafts);channel='email';notice='Your three drafts are ready. Choose a format to read, edit, or copy.';
    } catch(e) {if(pending===request&&current())error=e.name==='AbortError'?'AI took too long. Please try again.':e.message;}
    finally {
      clearTimeout(timer);
      if(pending===request){pending=null;if(current()){render();if(drafts&&!error){root.querySelector('.procedure-drafts').scrollIntoView({behavior:'smooth',block:'start'});root.querySelector('[data-procedure-format="email"]').focus();}}}
    }
  }
  render();
}

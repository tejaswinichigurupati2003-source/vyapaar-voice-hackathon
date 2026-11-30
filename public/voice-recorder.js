// Tap-to-record keeps the first recording alive while browser permission is granted.
export function createVoiceRecorder({button,onStatus,onError,onAudio,onBusy=()=>{},onStart=()=>{},enabled=()=>true,
  mediaDevices=globalThis.navigator?.mediaDevices,Recorder=globalThis.MediaRecorder,
  setTimer=setTimeout,clearTimer=clearTimeout,maxDuration=20000}) {
  let phase='idle',stream,recorder,timer,chunks=[],failed=false,generation=0;
  function refresh(){
    button.disabled=!enabled()||phase==='requesting'||phase==='processing';
    button.classList.toggle('recording',phase==='recording');
    button.setAttribute('aria-pressed',String(phase==='recording'));
    button.setAttribute('aria-label',phase==='recording'?'Stop recording':'Start recording');
  }
  function release(){clearTimer(timer);timer=null;stream?.getTracks().forEach(track=>track.stop());stream=null;}
  function idle(){release();phase='idle';onBusy(false);refresh();}
  function stop(){
    if(phase!=='recording')return;
    phase='processing';clearTimer(timer);refresh();onStatus('Transcribing your words…');
    try{recorder.stop();release();}
    catch{failed=true;idle();onError('Recording was interrupted. Tap the microphone to try again.');}
  }
  async function start(){
    if(phase!=='idle'||!enabled())return;
    if(!mediaDevices?.getUserMedia||!Recorder){onError('Microphone recording is unavailable in this browser. Open the site in Chrome, Edge, or Safari, or type your command.');return;}
    const attempt=++generation;
    phase='requesting';refresh();onStatus('Allow microphone access to start recording…');
    try {
      const granted=await mediaDevices.getUserMedia({audio:true});
      if(attempt!==generation){granted.getTracks().forEach(track=>track.stop());return;}
      stream=granted;
      const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus','audio/webm'].find(type=>Recorder.isTypeSupported(type));
      recorder=new Recorder(stream,mime?{mimeType:mime}:undefined);chunks=[];failed=false;
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onerror=()=>{failed=true;if(phase==='recording'&&recorder.state==='recording')stop();else idle();onError('Recording was interrupted. Tap the microphone to try again.');};
      recorder.onstop=async()=>{
        try {
          if(failed)return;
          const audio=new Blob(chunks,{type:recorder.mimeType||mime||'audio/webm'});
          if(!audio.size){onError('No audio was captured. Tap the microphone, speak, then tap it again to stop.');return;}
          await onAudio(audio);
        }catch(error){onError(error.message||'Could not transcribe this recording. Please try again.');}
        finally{idle();}
      };
      recorder.start();phase='recording';onStart();onBusy(true);refresh();
      onStatus('Listening… tap the microphone again to stop');
      timer=setTimer(stop,maxDuration);
    }catch(error){
      idle();
      const messages={NotAllowedError:'Microphone access is blocked. Allow the microphone in your browser’s site permissions, then tap to try again.',SecurityError:'Microphone access is blocked by this browser. Open the site in Chrome, Edge, or Safari.',NotFoundError:'No microphone was found. Connect a microphone and try again.',NotReadableError:'Your microphone is busy or unavailable. Close other apps using it, then try again.'};
      onError(messages[error.name]||'The microphone could not start. Check your microphone and browser permissions, then try again.');
    }
  }
  function cancel(){generation++;failed=true;const active=recorder;idle();if(active?.state==='recording')active.stop();}
  const toggle=()=>{if(phase==='recording')stop();else if(phase==='idle')void start();};
  button.addEventListener('click',toggle);refresh();
  return {start,stop,cancel,refresh,get phase(){return phase;}};
}

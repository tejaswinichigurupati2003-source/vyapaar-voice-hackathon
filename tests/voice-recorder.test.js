import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceRecorder} from '../public/voice-recorder.js';

function setup({permission,empty=false,onAudio}={}){
  let stopCount=0,timer,instance;
  const attrs={},listeners={},statuses=[],errors=[],audio=[];
  const button={disabled:false,classList:{toggle(){}},setAttribute:(k,v)=>attrs[k]=v,addEventListener:(k,v)=>listeners[k]=v};
  const stream={getTracks:()=>[{stop(){stopCount++;}}]};
  class Recorder {
    static isTypeSupported(type){return type.startsWith('audio/webm');}
    constructor(){instance=this;this.state='inactive';this.mimeType='audio/webm;codecs=opus';}
    start(){this.state='recording';}
    stop(){this.state='inactive';this.ondataavailable({data:new Blob(empty?[]:['audio'])});queueMicrotask(()=>this.onstop());}
  }
  const recorder=createVoiceRecorder({button,Recorder,mediaDevices:{getUserMedia:permission||(()=>Promise.resolve(stream))},onStatus:s=>statuses.push(s),onError:e=>errors.push(e),onAudio:async blob=>{audio.push(blob);await onAudio?.(blob);},setTimer:cb=>(timer=cb,1),clearTimer(){}});
  return {recorder,button,attrs,listeners,statuses,errors,audio,stream,timer:()=>timer,stops:()=>stopCount,instance:()=>instance};
}
const settled=()=>new Promise(resolve=>setImmediate(resolve));

test('first tap survives an asynchronous permission prompt; second tap transcribes',async()=>{
  let grant;const permission=new Promise(resolve=>grant=resolve),s=setup({permission:()=>permission});
  s.listeners.click();assert.equal(s.recorder.phase,'requesting');assert.equal(s.button.disabled,true);
  // Releasing a pointer or a permission dialog taking focus has no stop handler.
  assert.equal(s.listeners.pointerup,undefined);assert.equal(s.listeners.lostpointercapture,undefined);
  grant(s.stream);await settled();assert.equal(s.recorder.phase,'recording');assert.equal(s.attrs['aria-pressed'],'true');assert.equal(s.button.disabled,false);
  s.listeners.click();await settled();assert.equal(s.audio.length,1);assert.equal(s.recorder.phase,'idle');assert.equal(s.attrs['aria-pressed'],'false');assert.equal(s.stops(),1);
});
test('a blocked microphone explains how to allow it and permits retry',async()=>{
  const s=setup({permission:()=>Promise.reject(Object.assign(new Error(),{name:'NotAllowedError'}))});
  await s.recorder.start();assert.equal(s.recorder.phase,'idle');assert.match(s.errors[0],/site permissions/);assert.equal(s.button.disabled,false);
});
test('maximum duration automatically stops and uploads once',async()=>{
  const s=setup();await s.recorder.start();s.timer()();s.recorder.stop();await settled();assert.equal(s.audio.length,1);assert.equal(s.stops(),1);
});
test('another tap cannot start a new recording while transcription is pending',async()=>{
  let finish;const pending=new Promise(resolve=>finish=resolve),s=setup({onAudio:()=>pending});await s.recorder.start();s.recorder.stop();await settled();
  assert.equal(s.recorder.phase,'processing');s.listeners.click();assert.equal(s.recorder.phase,'processing');assert.equal(s.button.disabled,true);
  finish();await settled();assert.equal(s.recorder.phase,'idle');assert.equal(s.audio.length,1);
});
test('empty audio produces a useful message without uploading',async()=>{
  const s=setup({empty:true});await s.recorder.start();s.recorder.stop();await settled();assert.equal(s.audio.length,0);assert.match(s.errors[0],/No audio/);assert.equal(s.recorder.phase,'idle');
});
test('leaving during permission acquisition releases the eventual stream',async()=>{
  let grant;const permission=new Promise(resolve=>grant=resolve),s=setup({permission:()=>permission});s.listeners.click();s.recorder.cancel();grant(s.stream);await settled();assert.equal(s.stops(),1);assert.equal(s.recorder.phase,'idle');assert.equal(s.audio.length,0);
});
test('transcription failure resets the recorder for another attempt',async()=>{
  const s=setup({onAudio:async()=>{throw Error('Speech service unavailable');}});await s.recorder.start();s.recorder.stop();await settled();assert.equal(s.recorder.phase,'idle');assert.equal(s.errors[0],'Speech service unavailable');assert.equal(s.button.disabled,false);
});

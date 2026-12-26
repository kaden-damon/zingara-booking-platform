import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {ChecksumException,FormatException} from '@zxing/library';
import QRCode from 'qrcode';
import {TicketReader,canRetryFrame} from '../lib/qr-reader';
import {issuedTicketCode,importedTicketCode} from '../lib/common';

test('video reader recovers from blank frames and preserves exact text on rotated and upright ticket symbols',async()=>{
  const reader=new TicketReader();
  const frame=createCanvas(960,540);
  const ctx=frame.getContext('2d');
  const read=()=>reader.decodeFromCanvas(frame as unknown as HTMLCanvasElement).getText();
  for(const sample of ['Z2-'+'FakeTest'.repeat(4),'ZNG-ZZZZZZ-01','ZNG-ZZZZZZ-01RTEST']){
    assert.ok(issuedTicketCode.test(sample)||importedTicketCode.test(sample));
    const symbol=await loadImage(await QRCode.toBuffer(sample,{margin:4,width:384,errorCorrectionLevel:'H'}));
    for(const angle of [0,Math.PI/2,Math.PI]){
      ctx.fillStyle='white';ctx.fillRect(0,0,960,540);
      assert.throws(read,canRetryFrame);
      ctx.save();
      ctx.translate(480,270);ctx.rotate(angle);ctx.drawImage(symbol,-192,-192);
      ctx.restore();
      assert.ok(read()===sample);
    }
  }
  assert.ok(canRetryFrame(new ChecksumException()));
  assert.ok(canRetryFrame(new FormatException()));
  assert.ok(!canRetryFrame(new Error('Camera disconnected')));
});

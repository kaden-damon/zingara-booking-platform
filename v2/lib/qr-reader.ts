import {BrowserQRCodeReader,HTMLCanvasElementLuminanceSource} from '@zxing/browser';
import {BinaryBitmap,ChecksumException,DecodeHintType,FormatException,GlobalHistogramBinarizer,HybridBinarizer,NotFoundException,QRCodeReader,type LuminanceSource} from '@zxing/library';

// The browser reader keeps scanning only for ordinary undecodable frames.
export function canRetryFrame(error:unknown){
  return error instanceof NotFoundException||error instanceof ChecksumException||error instanceof FormatException;
}

// Retain normal camera detection first. On printed tickets the JPEG edges of
// some QR patterns can confuse local thresholding. Try uniform lighting, then
// ZXing's isolated upright symbol reader for a tightly cropped, white-bordered QR.
export function decodeTicketImage(source:LuminanceSource){
  const reader=new QRCodeReader();
  try{return reader.decode(new BinaryBitmap(new HybridBinarizer(source)))}
  catch(error){
    const uniform=new BinaryBitmap(new GlobalHistogramBinarizer(source));
    try{return reader.decode(uniform)}
    catch{
      try{return reader.decode(uniform,new Map([[DecodeHintType.PURE_BARCODE,true]]))}
      catch{throw error}
    }
  }
}

export class TicketReader extends BrowserQRCodeReader{
  override decodeFromCanvas(canvas:HTMLCanvasElement){
    return decodeTicketImage(new HTMLCanvasElementLuminanceSource(canvas));
  }
}

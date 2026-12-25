"""Build the management guide from approved local screenshots; no application data."""
import argparse
import hashlib
import json
from pathlib import Path
from shutil import copyfile
from zipfile import ZipFile
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import simpleSplit

parser = argparse.ArgumentParser()
parser.add_argument("--source", required=True)
parser.add_argument("--desktop", required=True)
parser.add_argument("--admin-image", required=True)
args = parser.parse_args()
source = Path(args.source)
target = Path("private/verification-preview")
target.mkdir(parents=True, exist_ok=True)
copyfile(source / "Booking-Ticket-Verification-Preview.zip", target / "gallery.zip")
with ZipFile(target / "gallery.zip") as archive:
    entries = archive.namelist()
    assert len([name for name in entries if name.endswith(".png")]) == 74
    for name in entries:
        assert archive.read(name) == (source / name).read_bytes()

serif = Path("/System/Library/Fonts/Supplemental/Georgia.ttf")
if serif.exists():
    pdfmetrics.registerFont(TTFont("ZingaraSerif", str(serif)))
heading_font = "ZingaraSerif" if serif.exists() else "Times-Roman"
body_font = Path("/System/Library/Fonts/Supplemental/Arial.ttf")
if body_font.exists():
    pdfmetrics.registerFont(TTFont("Helvetica", str(body_font)))
W, H = landscape(A4)
gold, white, muted = HexColor("#ffd230"), HexColor("#fafafa"), HexColor("#b4b4bb")
pdf = target / "Booking-Ticket-Verification.pdf"
c = canvas.Canvas(str(pdf), pagesize=(W, H), pageCompression=1)
c.setTitle("Booking & Ticket Verification")
c.setAuthor("Zingara")
c.setSubject("Private management review using fictional examples")
preview = "https://book.zingara.co.za/admin/verification-preview"

def text(value, x, y, width, size=12, colour=muted, leading=None, font="Helvetica"):
    c.setFillColor(colour)
    c.setFont(font, size)
    gap = leading or size * 1.5
    for paragraph in value.split("\n"):
        for line in simpleSplit(paragraph, font, size, width):
            c.drawString(x, y, line)
            y -= gap
        y -= gap * .35
    return y

def page(number, title, subtitle=""):
    c.setFillColor(HexColor("#080809")); c.rect(0, 0, W, H, fill=1, stroke=0)
    c.drawImage("public/brand/wax-seal.png", 36, H-63, width=31, height=31, mask="auto")
    text("ZINGARA", 78, H-42, 350, 13, gold, font=heading_font)
    text("THE ROYAL COUNTESS", 78, H-56, 350, 7.5, muted)
    c.setStrokeColor(HexColor("#5a4f27")); c.setLineWidth(.5); c.line(36, H-77, W-36, H-77)
    text(title, 36, H-111, W-72, 25, white, font=heading_font)
    if subtitle: text(subtitle, 36, H-134, W-72, 10.5)
    text("Private management review  |  Fictional examples", 36, 22, 650, 8)
    c.setFillColor(gold); c.setFont("Helvetica", 8); c.drawRightString(W-36, 22, f"{number:02d} / 08")

def shot(filename, x, y, width, height, crop):
    image = ImageReader(str(source / filename))
    iw, ih = image.getSize()
    left, top, cw, ch = crop
    ch = min(ch, ih-top)
    scale = min(width/cw, height/ch)
    dx, dy = x+(width-cw*scale)/2, y+height-ch*scale
    c.saveState()
    clip = c.beginPath(); clip.rect(dx, dy, cw*scale, ch*scale); c.clipPath(clip, stroke=0)
    c.drawImage(image, dx-left*scale, dy-(ih-top-ch)*scale, width=iw*scale, height=ih*scale, mask="auto")
    c.restoreState()

def finish(): c.showPage()

page(1, "Booking & Ticket Verification", "A simple way to check a booking before travelling.")
y = text("Why we introduced it", 36, 395, 235, 17, gold, font=heading_font)
y = text("Guests have arrived with false bookings, tickets and payment confirmations. This feature helps guests check against Zingara's saved records before they arrive.", 36, y-12, 235, 12)
y = text("Screenshots and receipts supplied by a guest are not proof that Zingara received payment.", 36, y-12, 235, 12, white)
text("Private preview only. Public access is not activated.", 36, y-15, 235, 11, gold)
shot("01-initial-desktop.png", 295, 58, 510, 365, (450, 195, 540, 470))
text("Management preview", 36, 93, 235, 10, white)
text("book.zingara.co.za/admin/verification-preview", 36, 76, 245, 9, gold)
c.linkURL(preview, (36, 60, 281, 91), relative=0)
finish()

page(2, "Verify a booking", "A reference alone does not reveal booking or payment details.")
y = text("1  Enter booking details", 36, 390, 210, 14, gold)
y = text("Use the booking reference and the email address saved on that booking.", 36, y-8, 210, 11)
y = text("2  Confirm ownership", 36, y-16, 210, 14, gold)
y = text("Enter the six-digit code sent to the saved email address. Wrong or unknown details do not expose another guest's booking.", 36, y-8, 210, 11)
text("3  Read the result", 36, y-16, 210, 14, gold)
text("Check authenticity, saved payments and the separate admission guidance.", 36, y-44, 210, 11)
shot("01-initial-mobile.png", 275, 65, 250, 340, (20, 200, 350, 460))
shot("02-code-entry-mobile.png", 550, 65, 250, 340, (20, 200, 350, 370))
finish()

page(3, "Your verification code", "The existing branded Zingara email, with a clear one-time PIN.")
y = text("Six digits. Ten minutes.", 36, 390, 240, 18, gold, font=heading_font)
y = text("The code expires ten minutes after it was requested. It is used only at book.zingara.co.za/verify.", 36, y-14, 240, 12)
y = text("Never share the code. If you did not request it, ignore the email.", 36, y-14, 240, 12, white)
text("The preview shows a fictional code and sends no guest email. This example is not a usable customer PIN.", 36, y-18, 240, 10.5)
shot("13-code-email-desktop.png", 310, 52, 490, 375, (410, 24, 620, 590))
finish()

page(4, "Understand a verified result", "Green badges identify matched records. Payment Verified means matched receipt evidence. Admission is separate.")
cards = [("Fully paid", "paid", "Saved payments and balance are shown. Entrance checks still apply."),
         ("Deposit paid", "deposit", "The balance follows the booking agreement. Contact Box Office about admission."),
         ("Complimentary", "comp", "A genuine COMP booking does not need a payment receipt.")]
for i, (label, key, caption) in enumerate(cards):
    x = 36+i*263
    text(label, x, 425, 245, 13, gold)
    shot(f"result-preview-{key}-cape-town-mobile.png", x, 92, 245, 315, (20, 200, 350, 520))
    text(caption, x, 83, 245, 9.5)
finish()

page(5, "When verification is unsuccessful", "An unsuccessful check does not establish fraud.")
cases = [("Unable to verify", "03-unable-mobile.png", "Check the details or contact official Box Office."),
         ("Ticket cancelled", "result-preview-cancelled-cape-town-mobile.png", "The saved booking is genuine, but this ticket is not valid for admission."),
         ("Ticket already used", "result-preview-used-johannesburg-mobile.png", "A previously used ticket cannot be used for another admission.")]
for i, (label, filename, caption) in enumerate(cases):
    x = 36+i*263
    text(label, x, 425, 245, 13, gold)
    shot(filename, x, 98, 245, 312, (20, 200, 350, 530))
    text(caption, x, 84, 245, 9.5)
text("Official help: boxoffice@zingara.co.za  |  021 891 0448", 36, 443, W-72, 10, white)
finish()

page(6, "Report a suspected scam", "A short form, optional details and protected supporting images.")
shot("06-report-form-desktop.png", 36, 56, 358, 370, (450, 195, 540, 715))
shot("11-submission-mobile.png", 455, 200, 310, 225, (20, 200, 350, 350))
text("What to include", 445, 181, 330, 14, gold)
text("Your contact email, what happened, and any useful listing, contact or payment details. Never include passwords, PINs, card credentials or banking login information.", 445, 157, 330, 11)
text("A report does not confirm a booking, admission, fraud or recovery of money. Contact your bank or payment provider promptly.", 445, 84, 330, 10)
finish()

page(7, "How staff review reports", "A compact register with secure evidence and a simple New / Reviewed workflow.")
admin = ImageReader(args.admin_image)
iw, ih = admin.getSize(); scale = min((W-72)/1160, 292/490)
left = 36+(W-72-1160*scale)/2
c.saveState(); clip=c.beginPath(); clip.rect(left, 154, 1160*scale, 490*scale); c.clipPath(clip,stroke=0)
c.drawImage(admin, left-140*scale, 154-(ih-90-490)*scale, width=iw*scale, height=ih*scale, mask="auto"); c.restoreState()
for i, (title, copy) in enumerate([
    ("Open and review", "Select a report, read its details and view protected evidence. Add an optional note and mark it Reviewed."),
    ("Restricted access", "Kaden controls preview access separately from genuine-report management. Only explicitly authorised staff may manage genuine reports."),
    ("Alerts stay off", "Proposed routing is Tracy and Fatima, CC Kaden. It remains disabled pending approval; no sensitive evidence is included in alerts."),
]):
    x=36+i*263; text(title,x,126,245,12,gold); text(copy,x,106,245,10)
finish()

page(8, "Management review and approval", "Review together. Public activation remains a separate decision.")
y=text("Use the private preview",36,405,350,17,gold,font=heading_font)
for title, copy in [("Guest Experience", "Try fictional bookings, email-code entry and result states."), ("Scam Reports", "Review simulated reports without accessing genuine guest records."), ("Preview Gallery", "Compare the approved desktop and mobile screens and download this guide."), ("Feedback", "Choose a section and leave comments. Your name and date are recorded; Kaden reviews feedback centrally.")]:
    y=text(title,36,y-10,350,12,white);y=text(copy,36,y-2,350,10.5)
y=text("Protected by design",445,405,350,17,gold,font=heading_font)
y=text("Normal staff sign-in and explicit access are required. Gallery files, reports and evidence are protected. Feedback never changes settings or activates features.",445,y-14,350,11)
y=text("Customer design and the PIN email are approved. Public verification, public scam reporting, alerts, external complaints and automatic deletion remain OFF.",445,y-16,350,11,white)
text("Management and legal/privacy approval are still required before public activation. Admission rules remain unchanged.",445,y-16,350,11)
text("book.zingara.co.za/admin/verification-preview",36,72,W-72,12,gold)
c.linkURL(preview,(36,60,W-36,88),relative=0)
finish()
c.save()
copyfile(pdf, Path(args.desktop))
digest=lambda file: hashlib.sha256(file.read_bytes()).hexdigest()
(target / "resources.json").write_text(json.dumps({"gallerySha256":digest(target/"gallery.zip"),"guideSha256":digest(pdf),"entries":entries},indent=2)+"\n")
print(json.dumps({"pages":8,"pdf":str(pdf.resolve()),"desktop":args.desktop,"galleryScreenshots":74,"galleryByteIdentical":True}))

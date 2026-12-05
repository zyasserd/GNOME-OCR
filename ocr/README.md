# screen-text-ocr

Fast OCR for screenshots: OpenCV finds the lines of text, parallel tesseract processes
read them, and words are printed as they're recognised. QR codes are decoded too.
The engine behind the [Screen Text](https://github.com/zyasserd/GNOME-OCR) GNOME Shell extension.

    screen-text-ocr --image screenshot.png
    screen-text-ocr --raw WIDTH HEIGHT STRIDE CHANNELS < pixels
    screen-text-ocr --image screenshot.png --region X Y W H   # read one area, harder

See `screen-text-ocr --help` for the output format.

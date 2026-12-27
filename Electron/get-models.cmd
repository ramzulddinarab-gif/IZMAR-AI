@echo off
cd /d "%~dp0"
if not exist models mkdir models
set R=https://github.com/k2-fsa/sherpa-onnx/releases/download
call :get %R%/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2 kws.tar.bz2
call :get %R%/asr-models/sherpa-onnx-whisper-tiny.en.tar.bz2 whisper.tar.bz2
tar -xf kws.tar.bz2 -C models && del kws.tar.bz2
tar -xf whisper.tar.bz2 -C models && del whisper.tar.bz2
del /q models\sherpa-onnx-whisper-tiny.en\tiny.en-encoder.onnx models\sherpa-onnx-whisper-tiny.en\tiny.en-decoder.onnx
echo Done.
goto :eof
:get
curl -L -C - -o %2 %1
if errorlevel 1 (timeout /t 3 >nul & goto get)
goto :eof

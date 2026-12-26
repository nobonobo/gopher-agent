# gopher-agent

Go言語マスコット Gopher の音声エージェント Web/PWA。
はうエージェント（vagent-pwa）とは別リポジトリとして分離したもの
（2026-12-26）。Gopherスプライトのみで、はう動画・サーバー声は含まない。

## 構成
- 静的サイト `public/`（相対パス構成、GitHub Pagesサブパス対応）＋
  Go WASMコア `wasm/`（文分割・読み上げ整形・母音口形。
  `GOOS=js GOARCH=wasm`、JSはDOM・マイク・音声・chibi-runtimeの
  グルーのみ。WASM読込失敗時はJSフォールバック）
- アバター: Gopherスプライト（胴＋頭＋耳左右＋目＋口のレイヤー。
  胴は頭の裏まで続く閉じた形、頭は輪郭の閉じた形、耳は付け根が
  頭の裏に隠れる形で、最初から別素材として分離。頭・耳は
  `assets-src/make-layers.py`、胴は顔なしボディ単体を再生成
  （ComfyUI seed 2801、ヘッドと線の太さを合わせるため細めの輪郭線を
  指定して6シード比較の上採用。色はヘッドのパレットに寄せ、
  `assets-src/regen/body2/build-body2.py`）して正規化したもの。
  頭と耳も別々に再生成（耳なし頭 seed 2702、耳単体 seed 2721、
  各6シード比較の上採用。生成された目・口・ハイライトは消去して
  鼻とマズルを描き直し、耳は完全な円形のまま頭の裏に配置。
  `assets-src/regen/head3/build-head3.py`）。chibi-ttsの音素
  タイミング（`durations`）で母音口形（あいうえお）を音声に同期し、
  目ぱちは独立タイマー（ランダム間隔・二重まばたきあり）
- モーション: Live2D風プロシージャルアニメーション。首の揺れ・
  傾き・呼吸の上下、耳の独立した小揺れと時々のぴくっ、視線の
  漂い、体の呼吸。発話中はTTS音量（AnalyserNode）に連動して
  うなずき・耳揺れが増し、聞き取り中は耳が立ち視線が落ち着く。
  全て平滑化してジッタなし。`prefers-reduced-motion` と設定の
  トグルで停止可能（localStorage保存）
- ASR: chibi-asr（ブラウザ内、既定int4 18MB）。マイクボタンは
  連続対話セッションのON/OFFのみで、会話ごとにOFFにならない。
  `listen()` へストリーミングpushし、途中経過（partial）を表示、
  発話確定（約0.6秒無音区切り）ごとに自動送信して聞き取り継続。
  TTS再生中はエコー防止のため入力を破棄し、再生終了後に再開。
  ターンは半二重キューで順次処理。テキストはEnter送信
  （IME変換中Enterは除外）
- TTS: chibi-tts＋chibi-yomi（ブラウザ内）。声は設定で
  mio / yamato を選択し localStorage 保存
- チャット: `POST https://muse.irieda.com/chat-text`
  （TTSなし。WorkerがVM中継なしで直接ガジェットAPIへ送る。
  NDJSONテキストのみ、音声添付なし）
- トークン: 設定画面で入力し localStorage 保存（削除ボタンあり）。
  リポジトリ・Pagesアセットには含まれない
- モデル／ランタイム取得: Pagesでは中継できないため、現状は
  既存Worker中継 `https://vagent-pwa.nobonobo.workers.dev/{chibi,model,models}/*`
  （CORS `*`）を絶対URLで参照する。完全独立化する場合は
  gopher-agent専用Worker中継を立てる（未実施）

## ローカル確認
```bash
cd wasm && GOOS=js GOARCH=wasm go build -o ../public/main.wasm .
cd ../public && python3 -m http.server 8000
# http://localhost:8000 （マイクは localhost か HTTPS でのみ許可）
```
`public/main.wasm` はCI生成物（gitignore済み）。無くても
JSフォールバックで動作する。

## GitHub公開手順
PC `C:\Users\nobo\Dropbox\Projects\gopher-agent` で:
```bash
gh repo create nobonobo/gopher-agent --public --source=. --remote=origin --push
```
その後 GitHub の Settings → Pages → Source を
「GitHub Actions」にする。以降 main へのpushで
`.github/workflows/pages.yml` が Go test → WASMビルド →
Pagesデプロイし、`https://nobonobo.github.io/gopher-agent/`
で公開される。

## 注意
- iOS Safari: マイク許可は HTTPS 必須。音声再生はユーザー操作後で
  ないと始まらないため、送信/録音ボタン押下時に AudioContext を
  解錠している。バックグラウンド常時通話は不可
- ASR は現状メインスレッド実行。認識中は UI が固まる可能性があり、
  Web Worker 化が次段階
- Service Worker はシェルのみキャッシュ。API・モデル・CDN は
  ネットワーク直行

# TETRA NOVA

**ガイドライン準拠の本格スタッカー × シューティングゲーム級の過剰演出。**
依存ライブラリゼロ、素の WebGL2 + Web Audio だけで動く「超・演出型」落ちものパズルです。

*A guideline-compliant stacker with maximal audiovisual excess — zero dependencies, pure WebGL2 + Web Audio, runs straight from `file://`.*

[![Play](https://img.shields.io/badge/%E2%96%B6%20PLAY-GitHub%20Pages-2ea44f?style=for-the-badge)](https://neuroi014.github.io/tetra-nova/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Dependencies](https://img.shields.io/badge/dependencies-0-orange.svg)](package.json)
[![Tests](https://img.shields.io/badge/tests-42%20passing-brightgreen.svg)](test/core.test.js)

![READY→GO!! — 開幕の瞬間、グリッチと閃光が画面を切り裂く](docs/hero-go.gif)

## 遊ぶ

**ブラウザで今すぐ**: <https://neuroi014.github.io/tetra-nova/>

ローカルでも、ビルド・サーバ・ネット接続すべて不要です:

```bash
git clone https://github.com/Neuroi014/tetra-nova.git
open tetra-nova/index.html   # ダブルクリックでも可(Chrome 推奨 / Safari 可)
```

## 特徴

- **ガイドライン準拠のコア** — SRS(公式キックテーブル・TST キック昇格)、3-corner T-Spin 判定、7-bag、ホールド、ネクスト5、公式重力曲線(レベル20でほぼ 20G)、モダンなロック遅延カーブ、ブロックアウトのみのトップアウト
- **全部盛りの演出** — 音楽と同期して脈動するネビュラ背景、HDR ブルーム、衝撃波による画面歪み、3D 破片爆散、カメラオービットパンチ、漢字スタンプ(T-Spin「回」/ Tetris「轟」/ Perfect Clear「極」)、FEVER モード
- **パチンコ文法の先読み演出** — 盤面と NEXT を毎手シミュレーションし、「あと1手でテトリス / パーフェクトクリア」を検出して CHANCE(青)→ REACH(赤)→ 激アツ(金)と煽り、決めれば JACKPOT
- **リアルタイム生成の音楽** — コロブチカを実サンプル TR-808(base64 内蔵 167KB)のドリフトフォンクとしてシーケンス。レベルでレイヤーが増殖し、FEVER でバイレファンキに転調、プレイに音楽が応答(ラインクリア→トランペットのフィル、B2B→DJ エアホーン)
- **実況アナウンサー** — 音声合成(アセットゼロ)が TETRIS! / T-SPIN DOUBLE! / PERFECT CLEAR!! を絶叫
- **AI アトラクトモード** — ビームサーチの AI が実際のルール内で T-Spin Double → Tetris → FEVER → 警報域からの生還 → 終幕までを自動プレイするショーケース
- **タッチ対応** — スマホ / タブレットはジェスチャ操作、縦画面ではカメラが自動で引く
- **完全静的・ゼロ依存** — HTML 1 枚 + JS のみ。`file://` で動き、GitHub Pages にそのまま置ける

![テトリス炸裂 — RUSH 中の激アツ演出](docs/shot-tetris.jpg)

## 操作

### キーボード

| キー | 動作 |
|---|---|
| ← → | 移動(DAS / ARR 対応) |
| ↓ | ソフトドロップ |
| SPACE | ハードドロップ |
| ↑ / X | 右回転 |
| Z | 左回転 |
| A | 180° 回転 |
| C / SHIFT | ホールド |
| ESC / P | ポーズ |
| R | リスタート |
| M | ミュート |
| F | 演出強度切替(MINIMAL / LOW / HIGH / ULTRA) |

### タイトル画面

| キー | 動作 |
|---|---|
| ENTER | ゲーム開始 |
| D | 演出デモ(AI ショーケース。SPACE 長押しで操作のみ倍速) |
| S | 設定(音量・演出・操作速度) |
| J | サウンドテスト(全 BGM ジャンル試聴) |
| H | 遊び方 |

### スマホ / タブレット

| ジェスチャ | 動作 |
|---|---|
| 左右にドラッグ | 移動(1マスずつ追従) |
| タップ(画面 左 / 右) | 左回転 / 右回転 |
| 下へフリック | ハードドロップ |
| 長押し / 下へゆっくりドラッグ | ソフトドロップ(横移動したタッチでは無効 — 押し直しで再発動) |
| 上へフリック / HOLD 枠タップ | ホールド |
| 右上 ❚❚ | ポーズ |

## ゲーム仕様

テトリスガイドラインに準拠しています:

- **回転**: SRS 完全実装。公式キックテーブル、TST キックによる Mini → Full 昇格を含む
- **T-Spin**: 3-corner ルール(Full / Mini)
- **スコア**: Single 100 / Double 300 / Triple 500 / Tetris 800 / TSD 1200 / TST 1600、Back-to-Back ×1.5、コンボ、パーフェクトクリアボーナス(すべて ×レベル)
- **重力**: 公式曲線 `(0.8 − (L−1)×0.007)^(L−1)`。レベル 20 でほぼ 20G
- **ロック遅延**: レベル 20 まで 0.5 秒 + 15 回リセット。以降ゆるやかに締まり(レベル 30 で 0.35 秒 → 0.25 秒床)、リセット回数も 15 → 9 に絞られる。普通にプレイし続けられる範囲を保ちつつ、難度は上がり続ける
- **先行入力**: ライン消去の演出中や READY 中に押した回転・ホールドは次のミノ出現時に適用(押しっぱなしの DAS / IRS / IHS も持ち越し)
- **入力の慣性**: ライン消去の演出インターバル中も入力はバッファされ、押しっぱなしの移動・回転・ホールドはチャージ済み DAS / IRS / IHS として次のミノへ引き継がれる
- **トップアウト**: 最新ルール準拠のブロックアウトのみ(スカイライン上のロックは安全)

## アーキテクチャ

```
index.html      エントリ(完全静的・ビルドなし)
js/
  core.js       盤面・SRS・判定などの純粋ロジック(テスト対象)
  game.js       ゲームループ・入力・デモ AI・HUD
  renderer.js   WebGL2 描画(HDR ブルーム・ポストプロセス)
  shaders.js    GLSL シェーダ群
  effects.js    画面演出のオーケストレーション
  particles.js  3D 破片・花火・コインなどのパーティクル
  audio.js      Web Audio シーケンサ・シンセ・実況音声
  samples.js    TR-808 実サンプル(base64・167KB)
  gl.js / main.js  WebGL ユーティリティ・起動
test/           ゲームロジックのユニットテスト
tools/          デモ AI の回帰シミュレータ・サンプルビルダ等
```

- 映像・効果音はすべて手続き生成。外部アセットはロイヤリティフリーの TR-808 サンプルのみ(信号解析で 12 点を選定し、整音の上 base64 内蔵 — `file://` の CORS 制約を回避)
- カウベルと 808 サブは `playbackRate = 2^(Δsemitone/12)` でリピッチ演奏。デコード失敗時はシンセに自動フォールバック
- 音楽は 16 小節構成(ヴァース → ビルド → ドロップ → コーラス)をリアルタイムシーケンス。ゲーム状態(レベル・危険度・FEVER)でジャンルとレイヤーが変化

## 開発

```bash
npm test        # ゲームロジック 42 テスト(node test/core.test.js)
npm run sim     # デモ AI の統計回帰テスト(node tools/demo_sim.js)
npm run smoke   # スモークテスト(bash tools/smoke.sh)
```

デバッグ用 URL パラメータ:

| パラメータ | 効果 |
|---|---|
| `?seed=123` | 乱数シード固定 |
| `?demo=tetris\|tspin\|pc` | 自動デモ再生 |
| `?shot=1500&demo=tetris` | 決定論スクリーンショットモード |
| `?show=1` | 演出デモを直接起動 |
| `?audiotest` | 音声のヘッドレススモークテスト |
| `?fx=0..3` | 演出強度 |
| `?mute=1` / `?fps` | ミュート / FPS メーター |
| `?diag` / `?dbg=bg\|scene\|bright` | FBO 診断 / 中間バッファ表示 |

演出デモの幕構成は確率的です(バッグ・出目は無改変、AI の操作のみ)。40 シード計測で連チャン約 95% / FEVER 約 85% / T-Spin 約 65% を通過し、`tools/demo_sim.js` がこの統計の合否判定つき回帰テストになっています。

## クレジット

- **ドラムサンプル**: [MusicRadar SampleRadar](https://www.musicradar.com/news/sampleradar-808-samples)(ロイヤリティフリー。サンプル単体の再配布は不可)
- **BGM 原曲**: コロブチカ(パブリックドメイン)

## ライセンス

コードは [MIT License](LICENSE) です。「テトリス」は The Tetris Company の商標であり、本プロジェクトは非公式・非商用のファンメイド実装です。

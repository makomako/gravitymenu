# gravitymenu

スマホを傾けると、画面下部のメニューボタンが下り側へスライドして止まる。
持ち替えた手の親指の下へ、ボタンが寄ってくる。

A bottom-docked menu button that slides to the downhill side when the phone
is tilted, so it stays under whichever thumb is holding the phone.

**デモ:** https://makomako.github.io/gravitymenu/
（スマホで開いて「傾きセンサーを有効にする」をタップすると実機で試せる）

## 構想

スマホ向けWebサイトのハンバーガーメニューは、画面上部の左右どちらかに
固定されていることが多い。片手で持っていると反対側の上部は親指が届かない。
下部に固定しても、持ち替えるたびに遠くなる。

gravitymenuはボタンを画面下部に置き、傾きを「左右どちらに置くか」の
切り替えとして使う。

- 通常時は左下か右下に固定されている。押す瞬間、対象は動いていない
- 基準の持ち方から一定角度（既定15°）を一定時間（既定250ms）超えて傾けると、
  下り側へスライドして固定される。スマホを水平に戻してもボタンは戻らない
- 発火後は、傾きが中立付近（既定6°以内）に戻るまで再発火しない。
  一度の傾けで左右に暴れないためのヒステリシス
- 閾値に近づくとボタンが少しだけ下り方向へずれて、移動を予告する
- 左右端ぴったりだと親指が画面の縁に引っかかるので、
  端からのオフセット（既定24px）を調整できる
- ドラッグでも移動でき、離すと近い側に吸着する（センサーが使えない環境のフォールバック）
- 横向きでも使える。画面の向きに応じて傾きの軸（`gamma`／`beta`）を切り替え、
  向きが変わったら基準角度を取り直す
- スマホを垂直近くに立てた角度では`gamma`が不安定になるため、
  その範囲では判定を止めてボタンをその場に保つ

傾きに常時追従して転がり続ける方式も比較用に残してある（`mode: 'follow'`）。
狙う対象自体が動くため押しづらく、ドック方式が本命というのが現在の結論。

## デモ

調整パネル付きのデモページをGitHub Pagesで公開している。
https://makomako.github.io/gravitymenu/
iOS Safariでは傾きセンサーの許可をタップ操作から取る必要があるため、
デモでは「傾きセンサーを有効にする」ボタンから開始する。
センサーが使えない環境向けに、傾きシミュレーションのスライダーも付いている。

## 使い方

```html
<link rel="stylesheet" href="gravitymenu.css">
<button id="menuButton" type="button" aria-label="メニューを開く">
  <!-- ハンバーガーアイコン -->
</button>
<script src="gravitymenu.js"></script>
<script>
  const menu = new GravityMenu(document.getElementById('menuButton'), {
    offset: 24,
    onDock(side) {
      // メニューの開く側を side ('left' | 'right') に合わせる
    }
  });

  // iOSではユーザー操作の中で呼ぶこと
  document.getElementById('enableSensor').addEventListener('click', () => {
    menu.enableSensor();
  });
</script>
```

ボタンのタップ自体は通常の `click` イベントとして届くので、
メニューの開閉は利用側で実装する。ドラッグで移動した直後の
`click` は抑制される。

## オプション

| オプション | 既定値 | 説明 |
| --- | --- | --- |
| `mode` | `'dock'` | `'dock'`（左右に固定）か `'follow'`（傾きに常時追従） |
| `threshold` | `15` | ドック移動が発火する、基準からの傾き（度） |
| `holdMs` | `250` | 閾値を超え続ける必要がある時間（ミリ秒） |
| `deadZone` | `6` | 再発火のために戻る必要がある中立範囲（度） |
| `offset` | `24` | 画面端からボタンの外縁までの距離（px） |
| `bottomOffset` | `20` | safe-area下端からの距離（px） |
| `followRange` | `30` | followモードで可動範囲全体に対応する傾き（度） |
| `vibrate` | `false` | ドック確定時に短く振動させる（対応環境のみ） |
| `onDock` | `null` | ドック側が変わったときのコールバック |
| `onTilt` | `null` | 傾きサンプルごとのコールバック（デバッグ用） |
| `onSensorStatus` | `null` | センサー状態のコールバック |

メソッド: `enableSensor()` / `calibrate()` / `dock(side)` /
`setMode(mode)` / `setOffset(px)` / `setThreshold(deg)` /
`setHoldMs(ms)` / `setSimulatedTilt(deg|null)` / `destroy()`

`enableSensor()` は `'granted' | 'denied' | 'unsupported' | 'no-events'`
を解決するPromiseを返す。`'no-events'` は許可は得られたが値が届かない状態で、
埋め込みWebViewでセンサーがブロックされている場合に起きる。
リスナーは残るので、遅れて値が届けばそのまま動き出す。

基準角度は、センサー有効化直後の持ち方を自動で採用する。
`calibrate()` でいつでも今の持ち方を基準にし直せる。

## テスト

純粋関数と傾き判定の状態機械はNodeでテストできる。

```sh
node --test
```

## 先行例・関連

2027年1月にGitHub・npm・Webを調べた範囲では、端末の傾きで画面下部の
メニューボタンが左右へ移動して親指に寄るJSプロジェクトは見つからなかった。
近い先行例は次の通り。

- [Dynamic UI Adaptations for One-Handed Use of Large Mobile Touchscreen Devices](https://www.unibw.de/usable-security-and-privacy/publikationen/pdf/buschek2017interact.pdf)
  （INTERACT 2017）— 片手操作の研究。「Move」は右下のFloating Action
  Button／メニューを保持側へ移動させる概念で、トリガー例として
  短い手首の傾きが使われている。Androidネイティブの研究プロトタイプで、
  傾きは例示のトリガーにとどまる。
- [Gravity Menus for Hand-Held Devices](https://patents.searchlight.law/doc/US20110161884)
  （US20110161884A1、2011年公開）— 傾きセンサーで検出した
  「持ち上がった側の縁」の近くにメニューバーを表示し、傾き角度で
  項目数を変える特許。名前は同じだが、寄せる方向と対象が異なる。
- [Full-Tilt](https://github.com/hannesj/Full-Tilt) や
  [useDeviceTilt](https://glowyx-ui.com/docs/hooks/use-device-tilt/) は
  センサー値の正規化・取得のための部品で、メニューボタンの配置は扱わない。

## 参考

- [Window: deviceorientation イベント](https://developer.mozilla.org/ja/docs/Web/API/Window/deviceorientation_event)

## ライセンス

MIT

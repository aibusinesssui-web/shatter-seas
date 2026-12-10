# 砕海戦線 SHATTER SEAS

ボクセルでできた海賊船で撃ち合う、ブラウザ用の対戦ゲームです。最大6隻（オンライン対戦・CPU戦）。

**遊ぶ:** https://aibusinesssui-web.github.io/pirate-voxel/

- ドラッグで進む、タップで大砲を撃つ（キーボードは矢印 / WASD・Space・F）
- オンライン対戦は部屋コード方式。部屋を作った人のブラウザが中継役になり、プレイヤーどうしは WebRTC でつながります。

## 使っているもの

- [three.js](https://threejs.org/) r187（MIT License）— 3D描画
- [PeerJS](https://peerjs.com/) 1.5.5（MIT License）— P2P通信。接続の仲介に PeerJS の公開サーバー（0.peerjs.com）を使います
- [DotGothic16](https://fonts.google.com/specimen/DotGothic16) / [Silkscreen](https://fonts.google.com/specimen/Silkscreen)（SIL Open Font License）

船・島・効果音・BGM はすべてコードで作っています（画像や音声ファイルはありません）。

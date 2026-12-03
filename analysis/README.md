# 分析用Rスクリプト
実験コードは response、ID、試行の生データを保存する。Rで派生変数を作成する。
初回: Rで install.packages(c("readr","dplyr","tidyr","jsonlite")) を実行。
リポジトリのルートから:
```sh
Rscript analysis/preprocess.R "C:/private/raw.csv" "C:/private/analysis-output"
```
元CSVは読み取りのみ。出力先はリポジトリの外を指定し、参加者のデータや採点結果をGitHubに登録しない。
- tasks.csv: 完了課題と最終FB、作文、時間
- ai_turns.csv: 対話ターン単位の履歴
- questionnaire.csv: responseの展開、再符号化、理由別ダミー、CEFR
- participants.csv: 属性
- participant_analysis.csv: 参加者単位の時間比較とアンケート
- feedback_scoring.csv: 手動採点用の空欄（既存ファイルは上書きしない）
- questionnaire_audit.csv / trial_audit.csv: 除外・試行確認用
明示的にプレビューではないアンケートを対象にし、そこに記録された両条件のattempt_uidで結合する。複数セッション・キー重複・不整合は自動採用せず停止する。再実施回数を確認し採用方針を確定すること。研究参加の撤回者は入力前に除外すること。v7（2026-12-03）は6段階（1～6、中点3.5、再符号化−2.5～+2.5）。旧v4/v5/v6は8段階（1～8、中点4.5）として個別に処理可能。6段階と8段階の混在は停止し、尺度上限と中点を出力する。本実験の分析には最終版を使用する。旧v3以前は対象外。
CEFR換算は従来のJSルールをそのまま移植したもので、公式基準の新たな検証はしていない。現在の能力の実測ではない。
統計検定・採点結果の結合はこの段階では未実装。CSVの実データでの動作確認を実施してから本番運用する。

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
- questionnaire_ratings.csv: 参加者・項目ごとのA1〜A6の元回答（1〜8）
- questionnaire_reasons.csv: 参加者・選択肢ごとのB1/B2の回答（1=選択、0=非選択、空欄=欠損）
- questionnaire_comments.csv: B3の自由記述
- participants.csv: 属性
- participant_analysis.csv: 参加者単位の時間比較とアンケート
- feedback_scoring.csv: 手動採点用の空欄（既存ファイルは上書きしない）
- questionnaire_audit.csv / trial_audit.csv: 除外・試行確認用
明示的にプレビューではないアンケートを対象にし、そこに記録された両条件のattempt_uidで結合する。複数セッション・キー重複・不整合は自動採用せず停止する。再実施回数を確認し採用方針を確定すること。研究参加の撤回者は入力前に除外すること。旧v4/v5もresponseが保持されていれば処理対象。旧v3以前は質問項目が異なるため対象外。
CEFR換算は従来のJSルールをそのまま移植したもので、公式基準の新たな検証はしていない。現在の能力の実測ではない。
統計検定・採点結果の結合はこの段階では未実装。CSVの実データでの動作確認を実施してから本番運用する。

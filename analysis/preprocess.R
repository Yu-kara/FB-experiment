# Run from repository root: Rscript analysis/preprocess.R input.csv output_dir
suppressPackageStartupMessages({library(readr);library(dplyr);library(tidyr);library(jsonlite)})
source("analysis/cefr_mapping.R", encoding="UTF-8")
args <- commandArgs(trailingOnly=TRUE)
if(length(args)!=2L) stop("Usage: Rscript analysis/preprocess.R input.csv output_dir")
input <- normalizePath(args[1], mustWork=TRUE)
out <- args[2]
dir.create(out,recursive=TRUE,showWarnings=FALSE)
raw <- read_csv(input,col_types=cols(.default=col_character()),show_col_types=FALSE,na=c(""))
if(nrow(problems(raw))) stop("CSV parsing problems; inspect raw file before analysis.")
required <- c("feedback_phase","participant_id","session_id","attempt_uid","condition","essay_id","task_order","response","task_completed","task_duration_ms","questionnaire_preview","teacher_only_attempt_uid","collaborative_attempt_uid")
if(!all(required %in% names(raw))) stop("Missing columns: ",paste(setdiff(required,names(raw)),collapse=", "))
optional <- c("teacher_final_feedback","rt","trial_index","questionnaire_version","turn_index","user_prompt","followup_prompt","ai_feedback","action","api_error","essay_topic","essay_text","model","response_model","api_input","system_prompt","teacher_only_completed_attempt_count","collaborative_completed_attempt_count")
for(k in setdiff(optional,names(raw))) raw[[k]] <- NA_character_
truth <- function(x) !is.na(x)&tolower(x)%in%c("true","1")
falsehood <- function(x) !is.na(x)&tolower(x)%in%c("false","0")
keys <- c("participant_id","session_id")
ak <- c(keys,"attempt_uid")
tk <- c(ak,"turn_index")
save <- function(x,name) write_csv(x,file.path(out,paste0(name,".csv")),na="")
assert_unique <- function(x,key,label) {
  if(any(!complete.cases(x[,key,drop=FALSE]))||anyDuplicated(x[,key,drop=FALSE])) stop("Missing/duplicate key in ",label,"; inspect raw data.")
}
qall <- filter(raw,feedback_phase=="workload_questionnaire")
# Only explicit non-preview completed questionnaires are eligible. Do not assume missing flag means real.
q <- filter(qall,falsehood(questionnaire_preview))
save(select(qall,any_of(c(keys,"questionnaire_preview","questionnaire_version","teacher_only_attempt_uid","collaborative_attempt_uid"))),"questionnaire_audit")
if(!nrow(q)) stop("No explicitly non-preview questionnaire records.")
assert_unique(q,keys,"questionnaires")
if(anyDuplicated(q$participant_id)) stop("Multiple sessions for a participant; resolve before analysis.")
q <- filter(q,questionnaire_version %in% c("2026-11-30-v4","2026-11-30-v5","2026-11-30-v6"))
if(!nrow(q)) stop("No supported questionnaire versions.")
if(any(is.na(q$teacher_only_attempt_uid)|is.na(q$collaborative_attempt_uid))) stop("Missing linked attempt ID.")
# Use exact attempts referenced by questionnaire, never arbitrary latest rows.
links <- bind_rows(
  transmute(q,participant_id,session_id,attempt_uid=teacher_only_attempt_uid,expected_condition="teacher_only"),
  transmute(q,participant_id,session_id,attempt_uid=collaborative_attempt_uid,expected_condition="collaborative"))
assert_unique(links,ak,"linked attempts")
completed <- raw %>% filter(truth(task_completed),feedback_phase %in% c("teacher_only_feedback","review"))
complete <- completed %>% semi_join(links,by=ak) %>% mutate(teacher_final_feedback=coalesce(teacher_final_feedback,response))
assert_unique(complete,ak,"completed attempts")
tasks <- links %>% left_join(select(complete,all_of(ak),condition,essay_id,task_order,teacher_final_feedback,task_duration_ms),by=ak)
if(any(is.na(tasks$condition)|tasks$condition!=tasks$expected_condition)) stop("Linked attempt not found or condition mismatch.")
if(any(is.na(tasks$teacher_final_feedback)|!nzchar(trimws(tasks$teacher_final_feedback)))) stop("Missing final feedback.")
tasks$duration_seconds <- suppressWarnings(as.numeric(tasks$task_duration_ms))/1000
if(any(!is.finite(tasks$duration_seconds)|tasks$duration_seconds<0)) stop("Invalid duration.")
check <- tasks %>% group_by(participant_id,session_id) %>% summarise(valid=n()==2L&&n_distinct(essay_id)==2L&&setequal(task_order,c("1","2")), .groups="drop")
if(any(!check$valid)) stop("Essay or task order mismatch.")
intro <- raw %>% filter(feedback_phase=="task_intro") %>% semi_join(links,by=ak) %>% select(all_of(ak),essay_topic,essay_text)
assert_unique(intro,ak,"task introductions")
tasks <- left_join(tasks,intro,by=ak)
if(any(is.na(tasks$essay_text))) stop("Missing essay text in task_intro.")
save(tasks,"tasks")
# Turn-level logs: exact attempt and turn number; reviews link to the AI response they reviewed.
gen <- raw %>% filter(feedback_phase=="generation") %>% semi_join(links,by=ak) %>% mutate(ai_feedback=coalesce(ai_feedback,response)) %>% select(all_of(tk),user_prompt,ai_feedback,api_error,api_input,system_prompt,model,response_model,rt) %>% rename(generation_rt_ms=rt)
rev <- raw %>% filter(feedback_phase=="review") %>% semi_join(links,by=ak) %>% mutate(followup_prompt=coalesce(followup_prompt,if_else(action=="refine",response,NA_character_))) %>% select(all_of(tk),action,followup_prompt,rt) %>% rename(review_rt_ms=rt)
assert_unique(gen,tk,"AI generations"); assert_unique(rev,tk,"AI reviews")
previous_prompts <- rev %>%
  transmute(across(all_of(ak)),turn_index=as.character(as.integer(turn_index)+1L),previous_prompt=followup_prompt)
turns <- full_join(gen,rev,by=tk) %>% left_join(previous_prompts,by=tk) %>%
  mutate(user_prompt=coalesce(user_prompt,previous_prompt)) %>% select(-previous_prompt)
save(turns,"ai_turns")
dialogue <- turns %>%
  transmute(across(all_of(ak)),turn=as.integer(turn_index),ai_reply=ai_feedback,
    teacher_followup=if_else(action=="refine",followup_prompt,NA_character_)) %>%
  arrange(participant_id,session_id,attempt_uid,turn)
save(dialogue,"ai_dialogue")
a_items <- c("a1_grammar","a2_vocabulary","a3_spelling","a4_content","a5_organization","a6_overall")
reason_keys <- list(b1_reduced_reasons=c("error_detection","correction","explanation","verification","selection","composition","other","none"),b2_increased_reasons=c("reading","verification","inappropriate","selection","prompting","waiting","other","none"))
parse_response <- function(x) {
  if(is.na(x)) stop("Missing questionnaire response")
  r <- fromJSON(x,simplifyVector=FALSE)
  if(!is.list(r)||is.null(names(r))) stop("Response is not a JSON object")
  r
}
scalar_text <- function(x) if(length(x)==1L&&is.atomic(x)) as.character(x) else NA_character_
expand <- function(x) {
  r <- parse_response(x)
  v <- list()
  for(k in a_items) {
    v[[k]] <- scalar_num(r[[k]],1,8)
  }
  for(k in names(reason_keys)) {
    vals <- unlist(r[[k]],use.names=FALSE)
    valid <- reason_keys[[k]]
    ok <- length(vals)>0L && all(vals%in%valid) && !("none"%in%vals && length(vals)!=1L)
    for(opt in valid) v[[paste0(k,"_",opt)]] <- if(ok) as.integer(opt%in%vals) else NA_integer_
  }
  for(k in c("b3_comment","c1_feedback_experience","c2_ai_experience")) v[[k]] <- scalar_text(r[[k]])
  v$qualification_types <- paste(unlist(r$qualification_types),collapse=";")
  c(v,map_cefr(r))
}
counts <- completed %>% group_by(across(all_of(keys))) %>% summarise(
  teacher_only_count=as.character(sum(condition=="teacher_only",na.rm=TRUE)),
  collaborative_count=as.character(sum(condition=="collaborative",na.rm=TRUE)),
  .groups="drop")
q <- q %>% left_join(counts,by=keys) %>% mutate(
  teacher_only_completed_attempt_count=coalesce(teacher_only_completed_attempt_count,teacher_only_count),
  collaborative_completed_attempt_count=coalesce(collaborative_completed_attempt_count,collaborative_count))
expanded <- bind_rows(lapply(q$response,expand))
questionnaire <- bind_cols(select(q,all_of(keys),questionnaire_version,rt,teacher_only_attempt_uid,collaborative_attempt_uid,teacher_only_completed_attempt_count,collaborative_completed_attempt_count),expanded)
questionnaire_columns <- c(keys,a_items,
  unlist(lapply(names(reason_keys),function(item) paste(item,reason_keys[[item]],sep="_")),use.names=FALSE),
  "b3_comment","c1_feedback_experience","c2_ai_experience","qualification_types")
save(select(questionnaire,all_of(questionnaire_columns)),"questionnaire")
save(select(questionnaire,all_of(keys),c1_feedback_experience,c2_ai_experience,qualification_types,starts_with("cefr_"),toeic_combined_score),"participants")
wide <- tasks %>% select(all_of(keys),condition,essay_id,task_order,duration_seconds) %>% pivot_wider(names_from=condition,values_from=c(essay_id,task_order,duration_seconds))
save(select(wide,all_of(keys),duration_seconds_teacher_only,duration_seconds_collaborative),
  "feedback_times")
wide <- mutate(wide,duration_difference=duration_seconds_collaborative-duration_seconds_teacher_only)
save(left_join(wide,questionnaire,by=keys),"participant_analysis")
# Scoring template: no automatic judgement of feedback. Never overwrite manual scores.
score <- select(tasks,all_of(ak),condition,essay_id,teacher_final_feedback)
for(i in 1:13) score[[sprintf("T%02d",i)]] <- NA_integer_
score$AP <- NA_integer_;score$FP <- NA_integer_
if(!file.exists(file.path(out,"feedback_scoring.csv"))) save(score,"feedback_scoring") else message("Existing feedback_scoring.csv preserved; verify attempt IDs before using.")
target_columns <- sprintf("T%02d",1:13)
target_scores <- select(score,all_of(ak),condition,essay_id,all_of(target_columns))
if(!file.exists(file.path(out,"fb_target_scores.csv"))) {
  save(target_scores,"fb_target_scores")
} else {
  message("Existing fb_target_scores.csv preserved; verify attempt IDs before using.")
}
# Audit only allowlisted non-content fields; no IP, browser metadata, credentials, raw stimulus.
save(select(raw,any_of(c(keys,"feedback_phase","trial_index","attempt_uid","condition","essay_id","task_order","task_completed","questionnaire_preview","api_error"))),"trial_audit")
message("Preprocessing complete. Manual scoring and statistical analysis remain separate.")

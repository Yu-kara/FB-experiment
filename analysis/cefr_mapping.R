# Existing mapping rules ported from questionnaire.js v5, not newly validated.
CEFR_MAPPING_VERSION <- "mext-2018-2026-v2"
levels_cefr <- c("A1","A2","B1","B2","C1","C2")
scalar_num <- function(x, lo, hi, step=1) {
  if(length(x)!=1L || is.logical(x) || !is.atomic(x)) return(NA_real_)
  n <- suppressWarnings(as.numeric(x))
  if(!is.finite(n) || n<lo || n>hi || abs((n-lo)/step-round((n-lo)/step))>1e-7) return(NA_real_)
  n
}
cutoff <- function(n, cuts, labels=levels_cefr) {
  if(is.na(n)) return(NA_character_)
  i <- sum(n>=cuts)
  if(i==0L) NA_character_ else labels[i]
}
map_cefr <- function(r) {
  selected <- unlist(r$qualification_types, use.names=FALSE)
  eiken <- list(grade1=c(2304,3299),pre1=c(1980,2599),grade2=c(1728,2299),pre2plus=c(1550,1949),pre2=c(1400,1949),grade3=c(1400,1699))
  cambridge <- list(key=c(100,150),preliminary=c(120,170),first=c(140,190),advanced=c(160,210),proficiency=c(180,230))
  gtec_max <- c(core=840,basic=1080,advanced=1280,cbt=1400)
  candidates <- character()
  add <- function(source,level) if(length(level)==1L && !is.na(level)) candidates[source] <<- level
  lookup <- function(x,key) if(length(key)==1L && key %in% names(x)) x[[key]] else NULL
  bounded <- function(n,bounds,cuts) if(is.na(n)||length(bounds)!=2L||n<bounds[1]) NA_character_ else cutoff(min(n,bounds[2]),cuts)
  n <- function(key,lo,hi,step=1) scalar_num(r[[key]],lo,hi,step)
  if("eiken" %in% selected) add("eiken_cse",bounded(n("eiken_cse",0,3400),lookup(eiken,r$eiken_grade),c(1400,1700,1950,2300,2600)))
  if("toefl_old" %in% selected) add("toefl_old",cutoff(n("toefl_old_score",0,120),c(42,72,95),c("B1","B2","C1")))
  if("toefl_new" %in% selected) add("toefl_new",cutoff(n("toefl_new_score",1,6,.5),1:6))
  if("ielts" %in% selected) add("ielts",cutoff(n("ielts_score",0,9,.5),c(4,5.5,7,8.5),c("B1","B2","C1","C2")))
  if("teap" %in% selected) add("teap",cutoff(n("teap_score",80,400),c(135,225,309,375),c("A2","B1","B2","C1")))
  if("teap_cbt" %in% selected) add("teap_cbt",cutoff(n("teap_cbt_score",0,800,5),c(235,420,600,800),c("A2","B1","B2","C1")))
  combined <- NA_real_
  if("toeic" %in% selected) {
    lr <- n("toeic_lr_total",10,990,5); sw <- n("toeic_sw_total",0,400,10)
    if(!anyNA(c(lr,sw))) { combined <- lr+2.5*sw; add("toeic_mext_combined",cutoff(combined,c(320,625,1150,1560,1845))) }
  }
  if("cambridge" %in% selected) add("cambridge",bounded(n("cambridge_score",0,230),lookup(cambridge,r$cambridge_type),c(100,120,140,160,180,200)))
  if("gtec" %in% selected && length(r$gtec_type)==1L && r$gtec_type %in% names(gtec_max)) {
    g <- n("gtec_score",0,gtec_max[[r$gtec_type]])
    old <- cutoff(g,c(270,690,960,1190,1350)); new <- cutoff(g,c(260,680,930,1180,1350))
    era <- r$gtec_era
    add("gtec",if(identical(era,"old")) old else if(identical(era,"new")) new else if(identical(old,new)) old else NA_character_)
  }
  best <- if(length(candidates)) levels_cefr[max(match(candidates,levels_cefr))] else "Unknown"
  list(cefr_level=best,cefr_sources=paste(names(candidates)[candidates==best],collapse=";"),
       cefr_candidates=jsonlite::toJSON(as.list(candidates),auto_unbox=TRUE),
       toeic_combined_score=combined,cefr_mapping_version=CEFR_MAPPING_VERSION)
}

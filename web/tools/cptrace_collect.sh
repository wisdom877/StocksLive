#!/bin/bash
# 把网页长按取证埋点（/stocks/cptrace/*.gif）从 nginx access log 增量收到项目日志目录，
# 与 carplay 日志同处 logs/ 下，方便事后按日期查阅。
#
# 增量状态存 $OUTDIR/.offset，格式「inode offset」：
# - offset 损坏/非数字：告警并从头重采（宁可重复，不能永久停采还 exit 0）；
# - 日志轮转（inode 变）或被截断（size < offset）：从头采新文件；
# - 只处理到最后一个完整换行，半行留到下一轮拼完整；
# - grep 锚定请求行（"METHOD /path/cptrace/），referer 里含 cptrace/ 的不收；
# - 先写输出、成功后才原子推进 offset；任何失败 exit 非 0。
# 输出含 IP/UA，目录 700、文件 600。
umask 077
# 任务健康：退出时按退出码记录（失败触发 owner 告警限频）；记录失败不影响本脚本退出码
_jobhealth_record() {
  _rc=${1:-$?}
  _py="/www/wwwroot/stock-site/venv/bin/python"
  if [ -x "$_py" ]; then
    if [ "$_rc" -eq 0 ]; then
      "$_py" /www/wwwroot/stock-site/jobhealth.py --record cptrace_collect --ok >/dev/null 2>&1 || true
    else
      "$_py" /www/wwwroot/stock-site/jobhealth.py --record cptrace_collect --fail "exit $_rc" >/dev/null 2>&1 || true
    fi
  fi
  exit "$_rc"
}
trap _jobhealth_record EXIT
LOG="${CPTRACE_LOG:-/www/wwwlogs/106.53.132.252_80.log}"
OUTDIR="${CPTRACE_OUTDIR:-/www/wwwroot/stock-site/logs/cptrace}"

fail() { echo "cptrace_collect: $*" >&2; exit 1; }

mkdir -p "$OUTDIR" || fail "无法创建输出目录 $OUTDIR"
chmod 700 "$OUTDIR" 2>/dev/null || true

# 并发防重入（cron 重叠时后到的等前一个跑完，避免同一段重复采集）
if command -v flock >/dev/null 2>&1; then
  exec 9>"$OUTDIR/.lock" || fail "无法打开锁文件"
  flock 9 || fail "无法加锁"
fi

[ -f "$LOG" ] || fail "日志文件不存在：$LOG"
read -r INODE SIZE <<EOF
$(stat -c '%i %s' "$LOG" 2>/dev/null)
EOF
case "$INODE" in ''|*[!0-9]*) fail "无法 stat 日志文件：$LOG";; esac
case "$SIZE" in ''|*[!0-9]*) fail "无法 stat 日志文件：$LOG";; esac

LAST_INODE=""
LAST=0
if [ -f "$OUTDIR/.offset" ]; then
  read -r LAST_INODE LAST _rest < "$OUTDIR/.offset" || true
  case "$LAST" in
    ''|*[!0-9]*)
      # 兼容旧格式（只有一个数字）与损坏内容
      case "$LAST_INODE" in
        ''|*[!0-9]*)
          echo "cptrace_collect: offset 文件损坏（内容：$LAST_INODE $LAST），从头重采" >&2
          LAST_INODE="$INODE"; LAST=0 ;;
        *)
          LAST="$LAST_INODE"; LAST_INODE="$INODE" ;;
      esac
      ;;
  esac
  case "$LAST_INODE" in ''|*[!0-9]*) LAST_INODE="$INODE";; esac
fi

# 轮转（inode 变）或截断：新文件从头采
if [ "$LAST_INODE" != "$INODE" ] || [ "$SIZE" -lt "$LAST" ]; then
  LAST=0
fi

if [ "$SIZE" -eq "$LAST" ]; then
  exit 0
fi

# 只读快照区间 [LAST, SIZE)：采集期间新写入的留到下一轮，不重复不漏
CHUNK="$(mktemp "$OUTDIR/.chunk.XXXXXX")" || fail "无法创建临时文件"
trap '_r=$?; rm -f "$CHUNK"; _jobhealth_record $_r' EXIT
LEN=$((SIZE - LAST))
tail -c +"$((LAST + 1))" "$LOG" | head -c "$LEN" > "$CHUNK" \
  || fail "读取日志失败：$LOG"

# 读的过程中日志被轮转/截断：这段数据不可信，丢弃，下一轮按新 inode 重采
read -r INODE2 SIZE2 <<EOF
$(stat -c '%i %s' "$LOG" 2>/dev/null)
EOF
if [ "$INODE2" != "$INODE" ] || [ "$SIZE2" -lt "$SIZE" ]; then
  fail "日志在采集期间被轮转/截断，本轮放弃，下一轮重采"
fi

# 只处理完整行：末尾半行（还没写完）截掉，offset 不越过它
if [ -s "$CHUNK" ] && [ -n "$(tail -c 1 "$CHUNK")" ]; then
  sed -i '$d' "$CHUNK" || fail "处理临时文件失败"
fi
DONE=$(stat -c %s "$CHUNK") || fail "无法 stat 临时文件"
if [ "$DONE" -eq 0 ]; then
  exit 0
fi

OUT="$OUTDIR/cptrace-$(date +%Y%m%d).log"
# grep 锚定请求路径： "GET /stocks/cptrace/xxx.gif HTTP/1.1"
grep -E '"[A-Z]+ [^"[:space:]]*/cptrace/' "$CHUNK" >> "$OUT"
rc=$?
if [ "$rc" -gt 1 ]; then
  fail "grep/写入输出失败（rc=$rc），offset 不推进"
fi
chmod 600 "$OUT" 2>/dev/null || true

# 输出落盘成功后才推进 offset（原子写：临时文件 + mv）
NEW_OFF=$((LAST + DONE))
printf '%s %s\n' "$INODE" "$NEW_OFF" > "$OUTDIR/.offset.tmp" \
  || fail "写入 offset 失败"
mv "$OUTDIR/.offset.tmp" "$OUTDIR/.offset" || fail "更新 offset 失败"
chmod 600 "$OUTDIR/.offset" 2>/dev/null || true
exit 0

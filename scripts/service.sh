#!/usr/bin/env bash
# 工作台开机自启（macOS LaunchAgent）的管理脚本：status | start | stop | restart | logs | uninstall
set -euo pipefail

LABEL="ai.opc.workbench"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
LOG="$HOME/Library/Logs/opc-workbench/workbench.log"

loaded() { launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; }

case "${1:-status}" in
  status)
    if loaded; then
      launchctl print "$DOMAIN/$LABEL" | awk '/state =|pid =|last exit code =/ {print "  " $0}'
    else
      echo "未加载（没有开机自启）。运行：$0 start"
    fi
    curl -fsS --noproxy '*' --max-time 3 http://127.0.0.1:3456/api/health >/dev/null 2>&1 && echo "健康检查：正常 http://127.0.0.1:3456/" || echo "健康检查：没有响应"
    ;;
  start)
    [[ -f "$PLIST" ]] || { echo "找不到 $PLIST" >&2; exit 1; }
    loaded || launchctl bootstrap "$DOMAIN" "$PLIST"
    launchctl kickstart "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
    echo "已启动（开机自启已启用）。"
    ;;
  stop)
    loaded && launchctl bootout "$DOMAIN/$LABEL" && echo "已停止，并暂时取消开机自启（下次登录或运行 $0 start 会恢复）。" || echo "本来就没有在运行。"
    ;;
  restart)
    loaded || launchctl bootstrap "$DOMAIN" "$PLIST"
    launchctl kickstart -k "$DOMAIN/$LABEL"
    echo "已重启。"
    ;;
  logs)
    tail -n "${2:-80}" "$LOG"
    ;;
  uninstall)
    loaded && launchctl bootout "$DOMAIN/$LABEL" || true
    rm -f "$PLIST"
    echo "已卸载开机自启（日志保留在 $LOG）。之后用 scripts/start.sh 手动启动。"
    ;;
  *)
    echo "用法：$0 status|start|stop|restart|logs [行数]|uninstall" >&2
    exit 1
    ;;
esac

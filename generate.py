"""Проверяет статическое приложение HVF перед публикацией.

Имя сохранено для совместимости со старой командой запуска. Скрипт ничего
не генерирует и не изменяет: цели, дела и финансы задаёт только пользователь.
"""

import json
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
REQUIRED = (
    "index.html",
    "assistant.css",
    "assistant-navigation.css",
    "assistant-finance.css",
    "finance-ui.css",
    "assistant-planner.css",
    "assistant-reminders.css",
    "assistant-focus.css",
    "assistant-limits.css",
    "assistant-update.css",
    "assistant-guide.css",
    "assistant-motion.css",
    "assistant-onboarding.css",
    "assistant-mobile.css",
    "app-config.js",
    "assistant-ui.js",
    "assistant-navigation.js",
    "assistant-motion.js",
    "assistant-guide.js",
    "assistant-core.js",
    "assistant-forecast.js",
    "assistant-categories.js",
    "assistant-backup.js",
    "finance-money.js",
    "finance-categories.js",
    "finance-ledger.js",
    "finance-csv.js",
    "finance-import.js",
    "finance-view.js",
    "finance-budgets.js",
    "finance-goals.js",
    "finance-recurring.js",
    "finance-ui.js",
    "finance-ui-plan.js",
    "finance-analytics.js",
    "finance-health.js",
    "finance-charts.js",
    "finance-report.js",
    "finance-calendar.js",
    "finance-networth.js",
    "finance-rates.js",
    "finance-tools.js",
    "finance-ui-analytics.js",
    "finance-ui-calendar.js",
    "finance-ui-networth.js",
    "finance-ui-rates.js",
    "finance-ui-import.js",
    "finance-ui-tools.js",
    "finance-ui-insights.css",
    "finance-brand.css",
    "assistant-planner.js",
    "assistant-weekly.js",
    "assistant-store.js",
    "assistant-focus.js",
    "assistant-limits.js",
    "assistant-extras.js",
    "assistant-reminders.js",
    "reminders-config.js",
    "pwa.js",
    "service-worker.js",
    "firebase-config.js",
    "favicon.svg",
    "apple-touch-icon.png",
    "apple-touch-icon-v2.png",
    "apple-touch-icon-v3.png",
    "icon-192.png",
    "icon-512.png",
    "manifest.webmanifest",
    "privacy.html",
)


def main() -> None:
    missing = [name for name in REQUIRED if not (ROOT / name).is_file()]
    if missing:
        raise SystemExit("Missing application files: " + ", ".join(missing))

    manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))
    for icon in manifest.get("icons", []):
        if not (ROOT / urlsplit(icon["src"]).path).is_file():
            raise SystemExit("Missing manifest icon: " + icon["src"])

    print("HVF static application validated. No user data or HTML was modified.")


if __name__ == "__main__":
    main()

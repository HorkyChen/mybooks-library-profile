# -*- coding: utf-8 -*-
"""书库画像 —— MyBooks Toolbox 外部工具后端。

统计全部经 Core API 读取，不直接访问 Calibre 数据库：
  all_book_ids()      取全库 id
  get_data_as_dict()  一次批量取完整元数据
                      注意：源码注释说明其实现会遍历全库逐条判断 id in ids，
                      循环里单本调用会退化为 O(N²)，因此这里只调用一次、传全部 id。
"""
import collections
import datetime
import logging

from webserver.handlers.base import BaseHandler, js, auth
from webserver.services import AsyncService
from webserver.toolbox.base_tool import BaseTool

# 广告 / 引流类标签关键词，命中即视为水印标签
JUNK_PAT = ("雅书", "yabook", "分享", "索搜", "搜索", "free", "微信", "公众号：一周研习社")
SEG_SIZE = 150
TOP_TAGS = 20
TOP_AUTHORS = 12
TOP_BOOKS = 24
RECENT_N = 12


def _is_junk(tag):
    low = (tag or "").lower()
    return any(k.lower() in low for k in JUNK_PAT)


class LibraryProfile(BaseTool):
    service_item_name = "书库画像"

    @staticmethod
    def info():
        return {
            "tool_id": "library_profile",
            "name": "书库画像",
            "description": "书库统计画像：画像速读、规模、评分分布、质量分层、标签与作者排行、入库趋势",
            "revision": "1.1.0",
            "author": "AOC",
            "publish_date": "2026-12-09",
            "repo_url": "local://library_profile",
        }

    @AsyncService.register_function
    def build_stats(self):
        ids = self.api.calibre.all_book_ids()
        total = len(ids)
        books = self.api.calibre.get_data_as_dict(ids) if ids else []

        rows = []
        tag_counter = collections.Counter()
        author_counter = collections.Counter()

        for b in books:
            bid = b.get("id")
            if bid is None:
                continue
            tags = [str(t) for t in (b.get("tags") or ())]
            authors = [str(a) for a in (b.get("authors") or ())]
            try:
                rating = int(b.get("rating") or 0)
            except (TypeError, ValueError):
                rating = 0
            comments = (b.get("comments") or "").strip()
            formats = [str(f) for f in (b.get("available_formats") or ())]
            rows.append({
                "id": bid,
                "title": (b.get("title") or "").strip(),
                "authors": authors,
                "tags": tags,
                "rating": rating,
                "formats": formats,
                "has_comments": bool(comments),
            })
            for t in tags:
                tag_counter[t] += 1
            for a in authors:
                author_counter[a] += 1

        rated_rows = [r for r in rows if r["rating"] > 0]
        rated = len(rated_rows)
        avg = round(sum(r["rating"] for r in rated_rows) / rated, 2) if rated else 0.0
        hi8 = sum(1 for r in rated_rows if r["rating"] >= 8)
        hi9 = sum(1 for r in rated_rows if r["rating"] >= 9)

        dist_counter = collections.Counter(r["rating"] for r in rated_rows)
        rating_dist = [{"score": s, "count": dist_counter.get(s, 0)} for s in range(10, 0, -1)]

        no_tag = sum(1 for r in rows if not r["tags"])
        junk = sum(1 for r in rows if any(_is_junk(t) for t in r["tags"]))
        no_comments = sum(1 for r in rows if not r["has_comments"])

        max_id = max(ids) if ids else 0

        # 一次性分桶，避免对每个分段都全量过滤一次（段数 × 全库）
        buckets = collections.defaultdict(list)
        for r in rows:
            buckets[(r["id"] - 1) // SEG_SIZE].append(r)

        segments = []
        lo = 1
        while lo <= max_id:
            seg = buckets.get((lo - 1) // SEG_SIZE, [])
            seg_rated = [r for r in seg if r["rating"] > 0]
            seg_hi8 = sum(1 for r in seg_rated if r["rating"] >= 8)
            segments.append({
                "label": "%d-%d" % (lo, lo + SEG_SIZE - 1),
                "n": len(seg),
                "rated": len(seg_rated),
                "avg": round(sum(r["rating"] for r in seg_rated) / len(seg_rated), 2) if seg_rated else 0.0,
                "hi8": seg_hi8,
                "hi8pct": round(seg_hi8 / len(seg_rated) * 100, 1) if seg_rated else 0.0,
                "notag": sum(1 for r in seg if not r["tags"]),
                "junk": sum(1 for r in seg if any(_is_junk(t) for t in r["tags"])),
            })
            lo += SEG_SIZE

        top_books = sorted(
            [r for r in rows if r["rating"] >= 9],
            key=lambda r: (-r["rating"], r["id"]),
        )[:TOP_BOOKS]

        recent = sorted(rows, key=lambda r: r["id"], reverse=True)[:RECENT_N]

        return {
            "generated_at": datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "total": total,
            "authors": len(author_counter),
            "tags": len(tag_counter),
            "rated": rated,
            "rated_pct": round(rated / total * 100, 1) if total else 0.0,
            "avg": avg,
            "hi8": hi8,
            "hi8_pct_of_rated": round(hi8 / rated * 100, 1) if rated else 0.0,
            "hi9": hi9,
            "no_tag": no_tag,
            "junk": junk,
            "no_comments": no_comments,
            "rating_dist": rating_dist,
            "segments": segments,
            "top_tags": [{"name": n, "count": c} for n, c in tag_counter.most_common(TOP_TAGS)],
            "top_authors": [{"name": n, "count": c} for n, c in author_counter.most_common(TOP_AUTHORS)],
            "top_books": [
                {"id": r["id"], "title": r["title"], "authors": r["authors"], "rating": r["rating"]}
                for r in top_books
            ],
            "recent": [
                {
                    "id": r["id"],
                    "title": r["title"],
                    "authors": r["authors"],
                    "tags": r["tags"],
                    "formats": r["formats"],
                }
                for r in recent
            ],
            "junk_pattern": list(JUNK_PAT),
        }


class StatsHandler(BaseHandler):
    @js
    @auth
    def get(self):
        try:
            data = LibraryProfile().build_stats()
        except Exception as err:
            logging.exception("[library_profile] 统计失败")
            return {"err": "stats.failed", "msg": str(err)}
        return {"err": "ok", "data": data}

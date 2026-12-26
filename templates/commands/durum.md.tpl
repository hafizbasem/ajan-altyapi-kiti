---
description: Makine, kontrol duzlemi, Browse, Tailscale Serve ve masaustu kilidi hizli durum ozeti
agent: {{opencode.agent}}
model: {{opencode.agentModel}}
---

`{{machine.label}}` makinesinin hızlı sağlık ve operasyon durumunu çıkar:

1. `ajan_status` çağır (OpenCode, canlı MCP sunucuları, Chrome, Browse, Tailscale Serve, disk/RAM, `agentd` bellek, kuyruk, yedek zekâ).
2. `ajan_fleet_status` ile filodaki diğer PC'lerin durumunu gör (tanımlı peer varsa).
3. `ajan_guardian_events(tail=10)` ile son güvenlik engeli/redaksiyon olaylarını kontrol et (olay varsa vurgula).
4. `ajan_desktop_lock(action="status")` ile masaüstü kilidinin durumunu kontrol et.
5. `ajan_jobs_list(limit=5)` ile son işleri gör.
6. Sonucu telefondan (OpenCode Mobile metin veya sesli arama) tek bakışta okunabilecek kısa Türkçe maddeler hâlinde özetle; varsa uyarı/arızaları en üstte vurgula.

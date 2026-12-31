# Switching games in a batch worker

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89) · [Space #51](https://github.com/bardic-inspiration/space/issues/51) · correct [Compiled once](../docs/inspecting.md#compiled-once).

A batch worker retains compiled rules for **one** rules hash at a time. Switching hashes releases the previous registry and every variant that refers to it. A return to an evicted hash requests the input again. A map, scenario or binding edit reuses the active rules. The page and interactive session keep their own caches.

**Design choice.** A pool runs one batch at a time. Retaining a second large registry in each worker can slow later games. First prove eviction and reuse with the real worker protocol. Do not assume that eviction alone fixes the timing. If the slowdown persists, recycle batch workers on a rules change and repeat the measurement.

Compare fresh and same-page runs of 100 Junkyard and 100 seven-card stud matches, each after 40 Worg vs Scout matches. Use the same browser, hardware, pool size and seed lists, report repeat timings and memory where measurable, and check identical records. Investigate any repeatable penalty outside fresh-run variation before declaring the issue fixed. Keep the stud speed check. [#53](https://github.com/bardic-inspiration/space/issues/53) owns reinstating the machine-sensitive Junkyard limit.

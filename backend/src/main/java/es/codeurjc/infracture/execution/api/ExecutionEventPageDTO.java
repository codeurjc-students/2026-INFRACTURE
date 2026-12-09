package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.application.ExecutionHistoryService.EventPage;
import es.codeurjc.infracture.execution.domain.ExecutionEvent;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

// One bounded page of persisted events or logs for history inspection.
// Each item has the same JSON shape as an SSE event message so the frontend shares its formatting.
public record ExecutionEventPageDTO(
        List<Map<String, Object>> items,
        boolean hasMore,
        long nextAfter,
        Instant expiredAt,
        long retentionDays) {

    static ExecutionEventPageDTO of(EventPage page) {
        return new ExecutionEventPageDTO(
                page.items().stream().map(ExecutionEventPageDTO::toItem).toList(),
                page.hasMore(),
                page.nextAfter(),
                page.expiredAt(),
                page.retentionDays());
    }

    static Map<String, Object> toItem(ExecutionEvent event) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("id", event.getId());
        data.put("executionId", event.getExecutionId());
        data.put("componentKey", event.getComponentKey());
        data.put("kind", event.getKind().name());
        data.put("at", event.getAt());
        data.putAll(event.getPayload());
        return data;
    }
}

package es.codeurjc.infracture.execution.api;

import es.codeurjc.infracture.execution.application.ExecutionHistoryService;
import es.codeurjc.infracture.execution.application.ExecutionHistorySort;
import es.codeurjc.infracture.execution.application.ExecutionResultFilter;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.security.Principal;
import java.time.Instant;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/executions")
public class ExecutionHistoryController {

    private final ExecutionHistoryService history;
    private final ExecutionMapper mapper;

    public ExecutionHistoryController(ExecutionHistoryService history, ExecutionMapper mapper) {
        this.history = history;
        this.mapper = mapper;
    }

    @GetMapping
    public Page<ExecutionSummaryDTO> listOwn(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "10") @Min(1) @Max(100) int size,
            @RequestParam(required = false) Long scenarioId,
            @RequestParam(required = false) String result,
            @RequestParam(required = false) Instant from,
            @RequestParam(required = false) Instant to,
            @RequestParam(defaultValue = "recent") String sort,
            Principal principal) {
        return history.listOwn(
                principal.getName(),
                scenarioId,
                ExecutionResultFilter.fromValue(result),
                from,
                to,
                ExecutionHistorySort.fromValue(sort),
                PageRequest.of(page, size))
                .map(mapper::toSummaryDTO);
    }
}

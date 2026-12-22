package es.codeurjc.infracture.activity.api;

import es.codeurjc.infracture.activity.application.ActivityService;
import es.codeurjc.infracture.identity.application.UserService;
import es.codeurjc.infracture.security.AuthenticatedUser;
import java.time.ZoneId;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class ActivityController {

    private final ActivityService service;
    private final UserService userService;
    private final ActivityMapper mapper;

    public ActivityController(ActivityService service, UserService userService, ActivityMapper mapper) {
        this.service = service;
        this.userService = userService;
        this.mapper = mapper;
    }

    @GetMapping("/users/me/activity")
    public ActivityDTO getOwnActivity(@AuthenticationPrincipal AuthenticatedUser user,
            @RequestParam(defaultValue = "UTC") ZoneId zone) {
        return mapper.toDTO(service.getOwnActivity(user.getId(), zone));
    }

    // It takes no time zone: by asking for the same day in many of them, anyone could work out when a run started.
    @GetMapping("/public/users/{username}/activity")
    public ActivityDTO getPublicActivity(@PathVariable String username) {
        return mapper.toDTO(service.getPublicActivity(userService.getActivePublicUser(username).getId()));
    }
}

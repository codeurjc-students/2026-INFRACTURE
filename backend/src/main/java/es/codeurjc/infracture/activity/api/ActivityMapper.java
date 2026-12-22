package es.codeurjc.infracture.activity.api;

import es.codeurjc.infracture.activity.application.Activity;
import org.mapstruct.Mapper;

@Mapper(componentModel = "spring")
public interface ActivityMapper {

    ActivityDTO toDTO(Activity activity);
}

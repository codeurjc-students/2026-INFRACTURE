package es.codeurjc.infracture.project.api;

import es.codeurjc.infracture.identity.domain.User;
import es.codeurjc.infracture.project.domain.Project;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import org.mapstruct.MappingConstants;

@Mapper(componentModel = MappingConstants.ComponentModel.SPRING)
public interface ProjectMapper {

    @Mapping(source = "owner", target = "author")
    ProjectDTO toDTO(Project project);

    ProjectDTO.AuthorDTO toAuthorDTO(User owner);
}

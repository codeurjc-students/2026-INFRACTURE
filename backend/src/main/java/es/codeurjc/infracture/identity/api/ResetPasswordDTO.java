package es.codeurjc.infracture.identity.api;

import com.fasterxml.jackson.annotation.JsonAnySetter;

public record ResetPasswordDTO(String email, String code, String newPassword) {

    @JsonAnySetter
    public void rejectUnknownField(String name, Object value) {
        throw new IllegalArgumentException("Unexpected password recovery field: " + name);
    }

    @Override
    public String toString() {
        return "ResetPasswordDTO[]";
    }
}

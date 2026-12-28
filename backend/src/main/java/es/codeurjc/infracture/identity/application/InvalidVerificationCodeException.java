package es.codeurjc.infracture.identity.application;

public class InvalidVerificationCodeException extends RuntimeException {

    public static final String MESSAGE = "The code is invalid or has expired.";

    public InvalidVerificationCodeException() {
        super(MESSAGE);
    }
}

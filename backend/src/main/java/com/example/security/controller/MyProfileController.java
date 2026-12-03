package com.example.security.controller;

import com.example.security.dto.UpdateEmailRequest;
import com.example.security.dto.UpdateUserContactRequest;
import com.example.security.dto.UserDto;
import com.example.security.security.SecurityAuditService;
import com.example.security.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/me/profile")
@PreAuthorize("hasAnyRole('PATIENT', 'OFFICE', 'OFFICE_ADMIN', 'SUPER')")
public class MyProfileController {
    private final UserService users;
    private final SecurityAuditService audit;

    public MyProfileController(UserService users, SecurityAuditService audit) {
        this.users = users;
        this.audit = audit;
    }

    @GetMapping
    public Profile get(Authentication actor) {
        return users.findByUsername(actor.getName()).map(users::toDto).map(Profile::from)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED));
    }

    @PutMapping("/contact")
    public Profile updateContact(@Valid @RequestBody UpdateUserContactRequest request,
                                 Authentication actor, HttpServletRequest http) {
        String username = actor.getName();
        UserDto updated = users.updateContactDetails(username, request.displayName(), request.telephone());
        audit.record("SELF_CONTACT_CHANGED", username, username, true, "self_service", http);
        return Profile.from(updated);
    }

    @PutMapping("/email")
    public Profile updateEmail(@Valid @RequestBody UpdateEmailRequest request,
                               Authentication actor, HttpServletRequest http) {
        String username = actor.getName();
        UserDto updated = users.proposeEmail(username, request.email());
        audit.record("SELF_EMAIL_VERIFICATION_REQUESTED", username, username, true, "self_service", http);
        return Profile.from(updated);
    }

    public record Profile(String displayName, String telephone, String email,
                          boolean emailVerified, String pendingEmail) {
        static Profile from(UserDto user) {
            return new Profile(user.displayName(), user.telephone(), user.email(),
                    user.emailVerified(), user.pendingEmail());
        }
    }
}

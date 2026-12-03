/*==========================================================================
Copyright © 2026 Charlie's Tenacity Ltd. All rights reserved.

This source code is proprietary and confidential. Unauthorised copying, modification, distribution or use is prohibited.
============================================================================*/
package com.example.security.controller;

import com.example.security.dto.CreateUserRequest;
import com.example.security.dto.UpdateEmailRequest;
import com.example.security.dto.UpdatePasswordRequest;
import com.example.security.dto.UpdateRolesRequest;
import com.example.security.dto.UpdateUserProfileRequest;
import com.example.security.dto.UserDto;
import com.example.security.dto.PageResponse;
import com.example.security.repository.OfficeAccountRepository;
import com.example.security.security.SecurityAuditService;
import com.example.security.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;


@RestController
@RequestMapping("/api/admin/users")
public class AdminUserController {
    private final UserService userService;
    private final SecurityAuditService auditService;
    private final OfficeAccountRepository officeRepository;

    public AdminUserController(UserService userService, SecurityAuditService auditService,
                               OfficeAccountRepository officeRepository) {
        this.userService = userService;
        this.auditService = auditService;
        this.officeRepository = officeRepository;
    }

    private static final int PAGE_SIZE = 50;

    @GetMapping
    public PageResponse<UserDto> allUsers(@RequestParam(defaultValue = "0") int page) {
        return PageResponse.from(userService.findAllUsers(PageRequest.of(Math.max(page, 0), PAGE_SIZE)));
    }

    @PostMapping
    public UserDto createUser(@Valid @RequestBody CreateUserRequest request, Authentication authentication, HttpServletRequest httpRequest) {
        String officeId = requireExistingOffice(request.officeId());
        UserDto created = userService.toDto(userService.createUser(request.username(), request.password(), request.email(), request.roles(), officeId, request.displayName(), request.telephone()));
        auditService.record("USER_CREATED", authentication.getName(), created.username(), true, "admin_created_user", httpRequest,
                Map.of("roles", String.valueOf(created.roles()), "officeId", officeId));
        return created;
    }

    @PutMapping("/{username}/profile")
    public UserDto updateProfile(@PathVariable String username,
                                 @Valid @RequestBody UpdateUserProfileRequest request,
                                 Authentication authentication,
                                 HttpServletRequest httpRequest) {
        String officeId = requireExistingOffice(request.officeId());
        UserDto updated = userService.updateProfile(username, request.displayName(), request.telephone(), officeId);
        auditService.record("USER_PROFILE_CHANGED", authentication.getName(), username, true,
                "admin_changed_user_profile", httpRequest, Map.of("officeId", officeId));
        return updated;
    }

    @PutMapping("/{username}/roles")
    public UserDto updateRoles(@PathVariable String username, @Valid @RequestBody UpdateRolesRequest request,
                               Authentication authentication, HttpServletRequest httpRequest) {
        UserDto updated = userService.updateRoles(username, request.roles());
        auditService.record("USER_ROLES_CHANGED", authentication.getName(), username, true, "admin_changed_roles", httpRequest,
                Map.of("roles", String.valueOf(updated.roles())));
        return updated;
    }

    @PutMapping("/{username}/password")
    public UserDto updatePassword(@PathVariable String username, @Valid @RequestBody UpdatePasswordRequest request,
                                  Authentication authentication, HttpServletRequest httpRequest) {
        UserDto updated = userService.updatePassword(username, request.password());
        auditService.record("USER_PASSWORD_CHANGED_BY_ADMIN", authentication.getName(), username, true, "admin_changed_password", httpRequest);
        return updated;
    }

    @PutMapping("/{username}/email")
    public UserDto proposeEmail(@PathVariable String username, @Valid @RequestBody UpdateEmailRequest request,
                                Authentication authentication, HttpServletRequest httpRequest) {
        UserDto updated = userService.proposeEmail(username, request.email());
        auditService.record("EMAIL_VERIFICATION_REQUESTED", authentication.getName(), username, true, "admin_proposed_email", httpRequest);
        return updated;
    }

    @DeleteMapping("/{username}")
    public void deleteUser(@PathVariable String username, Authentication authentication, HttpServletRequest httpRequest) {
        userService.deleteByUsername(username);
        auditService.record("USER_DELETED", authentication.getName(), username, true, "admin_deleted_user", httpRequest);
    }

    private String requireExistingOffice(String proposedOfficeId) {
        String officeId = proposedOfficeId == null ? null : proposedOfficeId.trim().toLowerCase();
        if (officeId == null || officeId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Office is required");
        }
        if (!officeRepository.existsByOfficeId(officeId)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Selected office does not exist");
        }
        return officeId;
    }
}

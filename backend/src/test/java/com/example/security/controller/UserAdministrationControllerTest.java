package com.example.security.controller;

import com.example.security.dto.CreateUserRequest;
import com.example.security.dto.UpdateUserProfileRequest;
import com.example.security.dto.UserDto;
import com.example.security.model.AppUser;
import com.example.security.model.Role;
import com.example.security.repository.OfficeAccountRepository;
import com.example.security.repository.UserRepository;
import com.example.security.security.SecurityAuditService;
import com.example.security.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.server.ResponseStatusException;

import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class UserAdministrationControllerTest {

    @Test
    void superMustSelectAnExistingOfficeWhenCreatingAUser() {
        UserService userService = mock(UserService.class);
        SecurityAuditService auditService = mock(SecurityAuditService.class);
        OfficeAccountRepository officeRepository = mock(OfficeAccountRepository.class);
        AdminUserController controller = new AdminUserController(userService, auditService, officeRepository);

        CreateUserRequest request = new CreateUserRequest(
                "new-user", "ChangeThisPassword123!", null, Set.of(Role.PATIENT),
                "", "New User", "01234567890");

        assertThatThrownBy(() -> controller.createUser(request, mock(Authentication.class), mock(HttpServletRequest.class)))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                        exception -> org.assertj.core.api.Assertions.assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void officeAdminCreationAlwaysInheritsTheAdministratorsOffice() {
        UserService userService = mock(UserService.class);
        UserRepository userRepository = mock(UserRepository.class);
        OfficeAccountRepository officeRepository = mock(OfficeAccountRepository.class);
        SecurityAuditService auditService = mock(SecurityAuditService.class);
        OfficeAdminUserController controller = new OfficeAdminUserController(
                userService, userRepository, officeRepository, auditService);

        AppUser officeAdmin = new AppUser();
        officeAdmin.setUsername("clinic-admin");
        officeAdmin.setOfficeId("goole");
        officeAdmin.setRoles(Set.of(Role.OFFICE_ADMIN));
        AppUser createdUser = new AppUser();
        createdUser.setUsername("new-user");
        UserDto createdDto = new UserDto(null, "new-user", null, false, null,
                Set.of(Role.PATIENT), "goole", "New User", "01234567890");

        Authentication authentication = mock(Authentication.class);
        when(authentication.getName()).thenReturn("clinic-admin");
        when(userRepository.findByUsername("clinic-admin")).thenReturn(Optional.of(officeAdmin));
        when(officeRepository.existsByOfficeId("goole")).thenReturn(true);
        when(userService.createUser(eq("new-user"), eq("ChangeThisPassword123!"), isNull(),
                eq(Set.of(Role.PATIENT)), eq("goole"), eq("New User"), eq("01234567890")))
                .thenReturn(createdUser);
        when(userService.toDto(createdUser)).thenReturn(createdDto);

        CreateUserRequest request = new CreateUserRequest(
                "new-user", "ChangeThisPassword123!", null, Set.of(Role.PATIENT),
                "another-office", "New User", "01234567890");
        controller.createUser(request, null, authentication, mock(HttpServletRequest.class));

        verify(userService).createUser("new-user", "ChangeThisPassword123!", null,
                Set.of(Role.PATIENT), "goole", "New User", "01234567890");
    }

    @Test
    void superCanUpdateContactDetailsAndOfficeTogether() {
        UserService userService = mock(UserService.class);
        SecurityAuditService auditService = mock(SecurityAuditService.class);
        OfficeAccountRepository officeRepository = mock(OfficeAccountRepository.class);
        AdminUserController controller = new AdminUserController(userService, auditService, officeRepository);
        Authentication authentication = mock(Authentication.class);
        when(authentication.getName()).thenReturn("super");
        when(officeRepository.existsByOfficeId("selby")).thenReturn(true);
        when(userService.updateProfile("member", "Long Name", "01904 123456", "selby"))
                .thenReturn(new UserDto(null, "member", null, false, null,
                        Set.of(Role.PATIENT), "selby", "Long Name", "01904 123456"));

        controller.updateProfile("member", new UpdateUserProfileRequest("Long Name", "01904 123456", "Selby"),
                authentication, mock(HttpServletRequest.class));

        verify(userService).updateProfile("member", "Long Name", "01904 123456", "selby");
    }
}

/*==========================================================================
Copyright © 2026 Charlie's Tenacity Ltd. All rights reserved.

This source code is proprietary and confidential. Unauthorised copying, modification, distribution or use is prohibited.
============================================================================*/
package com.example.security.dto;

import jakarta.validation.constraints.Size;

public record UpdateUserContactRequest(
        @Size(max = 200) String displayName,
        @Size(max = 40) String telephone
) {}

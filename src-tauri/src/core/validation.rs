use std::net::{Ipv4Addr, Ipv6Addr};

pub fn is_valid_http_url(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }

    let Some(rest) = strip_http_scheme(raw) else {
        return false;
    };

    let authority = match rest.find(['/', '?', '#']) {
        Some(idx) => &rest[..idx],
        None => rest,
    };
    if authority.is_empty() {
        return false;
    }

    let host_port = match authority.split_once('@') {
        Some((userinfo, host_port)) => {
            if !is_valid_userinfo(userinfo) || host_port.is_empty() {
                return false;
            }
            host_port
        }
        None => authority,
    };

    if let Some(after_bracket) = host_port.strip_prefix('[') {
        let Some((host, remainder)) = after_bracket.split_once(']') else {
            return false;
        };
        if host.parse::<Ipv6Addr>().is_err() {
            return false;
        }
        return remainder.is_empty() || is_valid_port_suffix(remainder);
    }

    let (host, port_suffix) = match host_port.split_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (host_port, None),
    };
    if !is_valid_standard_host(host) {
        return false;
    }
    match port_suffix {
        Some(port) => is_valid_port(port),
        None => true,
    }
}

fn strip_http_scheme(raw: &str) -> Option<&str> {
    for scheme in ["https://", "http://"] {
        let Some((prefix, rest)) = raw.split_at_checked(scheme.len()) else {
            continue;
        };
        if prefix.eq_ignore_ascii_case(scheme) {
            return Some(rest);
        }
    }
    None
}

fn is_valid_userinfo(userinfo: &str) -> bool {
    if userinfo.is_empty() || userinfo == ":" {
        return false;
    }
    !userinfo
        .chars()
        .any(|c| matches!(c, '@' | '/' | '?' | '#' | '\\' | '[' | ']'))
}

fn is_valid_standard_host(host: &str) -> bool {
    if host.is_empty() || host.starts_with('.') || host.ends_with('.') {
        return false;
    }
    if host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return host.parse::<Ipv4Addr>().is_ok();
    }
    host.split('.').all(is_valid_host_label)
}

fn is_valid_host_label(label: &str) -> bool {
    if label.is_empty() || label.starts_with('-') || label.ends_with('-') {
        return false;
    }
    label
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
}

fn is_valid_port(port: &str) -> bool {
    !port.is_empty()
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|p| p > 0)
}

fn is_valid_port_suffix(remainder: &str) -> bool {
    remainder.strip_prefix(':').is_some_and(is_valid_port)
}

#[cfg(test)]
mod tests {
    use super::is_valid_http_url;

    #[test]
    fn accepts_valid_http_and_https_urls() {
        let valid_urls = [
            "https://api.example.com",
            "https://api.example.com/v1",
            "HTTPS://API.EXAMPLE.COM/v1",
            "HtTp://LocalHost:3000/v1",
            "https://api.example.com?k=a:b",
            "https://api.example.com#section:1",
            "http://[::1]:8080/v1",
            "http://[2001:db8::1]/v1",
            "http://127.0.0.1:8080/v1",
            "https://api.example.com:65535/v1",
            "https://user:pass@api.example.com:443/v1",
            "http://my_relay-1.internal:80/v1",
        ];

        for url in valid_urls {
            assert!(is_valid_http_url(url), "expected valid url: {url}");
        }
    }

    #[test]
    fn rejects_invalid_http_and_https_urls() {
        let invalid_urls = [
            "",
            "relay.example.com",
            "ftp://api.example.com",
            "https://",
            "https:///path",
            "https://?x=1",
            "https://#frag",
            "https://api.example.com:99999",
            "https://api.example.com:65536",
            "https://api.example.com:0",
            "https://api.example.com:",
            "https://api.example.com:abc",
            "https://api.example.com:+80",
            "https://api.example.com:80:90",
            "http://[::1]:0/v1",
            "http://[::1]:99999/v1",
            "http://[::1]:/v1",
            "http://[::1",
            "http://[]/v1",
            "http://[not-ipv6]/v1",
            "https://.",
            "https://.example.com",
            "https://example.com.",
            "https://api..example.com",
            "https://-bad.example.com",
            "https://bad-.example.com",
            "https://@api.example.com",
            "https://:@api.example.com",
            "https://user@",
            "https://a@b@api.example.com",
            "http://999.999.999.999/v1",
            "https://api.example.com/has space",
            "https://api.example.com/\tpath",
            "https://api.example.com/\x00path",
            "https://api.example.com\\path",
            "中文://example.com",
        ];

        for url in invalid_urls {
            assert!(!is_valid_http_url(url), "expected invalid url: {url}");
        }
    }
}

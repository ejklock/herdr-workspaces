//! How a command fails, and the exit status each failure gets.

use std::fmt;
use std::io;

/// Why a command stopped. The caller branches on the kind through the exit status.
#[derive(Debug)]
#[non_exhaustive]
pub enum Failure {
    /// An argument was refused before anything was read (exit 2).
    Refused(String),
    /// A file is missing, is not a regular file, or leaves the root once symlinks are resolved (exit 3).
    Missing(String),
    /// Reading or writing failed after the arguments were accepted (exit 4).
    Io(String),
}

impl Failure {
    /// The exit status for this failure.
    pub fn exit_code(&self) -> i32 {
        match self {
            Self::Refused(_) => 2,
            Self::Missing(_) => 3,
            Self::Io(_) => 4,
        }
    }

    pub(crate) fn refused(message: impl Into<String>) -> Self {
        Self::Refused(message.into())
    }

    pub(crate) fn missing(message: impl Into<String>) -> Self {
        Self::Missing(message.into())
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(message) | Self::Missing(message) | Self::Io(message) => out.write_str(message),
        }
    }
}

impl std::error::Error for Failure {}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        Self::Io(error.to_string())
    }
}

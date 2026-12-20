//! Reads Claude Code transcripts on the machine they live on. Every value arrives as an argument that is checked
//! before anything is read (see `args`), so no value read from a file is ever spliced into a command or used as a path.
//!
//! Commands:
//! - `follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)...`: the whole new lines, filtered (see `follow`);
//! - `usage ROOT PATH OFFSET [KEY...]`: usage totals, each message once, with a checkpoint (see `usage`);
//! - `bind PID [ROOT]`: the session id and transcript path of a process, or "can't tell" (see `bind`);
//! - `image ROOT PATH START END`: the bytes of a range, one chunk at most (see `image`);
//! - `subagents ROOT PATH`: the sub-agents a session started, from their meta files (see `subagents`).
//!
//! `--tick MS` (a whole number from 10 to 1000) is how often `follow` looks at its files while it waits; the default
//! is 20.
//!
//! Exit 2: an argument was refused and nothing was read. Exit 3: a file is missing or outside the root. Exit 4: an
//! I/O error after the arguments were accepted.

pub mod args;
pub mod bind;
pub mod elide;
pub mod failure;
pub mod follow;
pub mod image;
pub mod subagents;
pub mod usage;

use failure::Failure;
use std::io::Write;
use std::time::Duration;

const MOST_SECONDS: u64 = 600;
const MOST_FILES: usize = 200;

/// The leading `--tick MS`, when there is one, and the arguments after it.
fn tick_option(rest: &[String], default: Duration) -> Result<(Duration, &[String]), Failure> {
    match rest {
        [flag, value, after @ ..] if flag == "--tick" => Ok((args::tick(value)?, after)),
        [flag] if flag == "--tick" => Err(Failure::refused("--tick needs a number of milliseconds")),
        _ => Ok((default, rest)),
    }
}

/// The tick of a `follow` call: the leading `--tick MS`, or the default of 20 ms, and the arguments after it.
fn follow_tick(rest: &[String]) -> Result<(Duration, &[String]), Failure> {
    tick_option(rest, follow::TICK)
}

/// The wanted files of a command, each with its position: the checked path and where to read it from.
fn wanted_files(root: &args::Root, wanted: &[String]) -> Result<Vec<follow::Wanted>, Failure> {
    if wanted.is_empty() || !wanted.len().is_multiple_of(2) || wanted.len() > MOST_FILES * 2 {
        return Err(Failure::refused("wanted files come as PATH WHERE pairs"));
    }
    wanted
        .chunks(2)
        .map(|pair| Ok(follow::Wanted { path: args::transcript(root, &pair[0])?, at: args::parse_where(&pair[1])? }))
        .collect()
}

fn budget_of(text: &str) -> Result<u64, Failure> {
    let budget = args::number(text, "budget")?;
    if budget == 0 {
        return Err(Failure::refused("seconds or budget refused"));
    }
    Ok(budget)
}

fn follow_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let (tick, rest) = follow_tick(rest)?;
    let [root, seconds, budget, wanted @ ..] = rest else {
        return Err(Failure::refused("usage: follow [--tick MS] ROOT SECONDS BUDGET (PATH WHERE)..."));
    };
    let root = args::root(root)?;
    let seconds = args::number(seconds, "seconds")?;
    let budget = budget_of(budget)?;
    if seconds > MOST_SECONDS {
        return Err(Failure::refused("seconds or budget refused"));
    }
    let files = wanted_files(&root, wanted)?;
    follow::run(&root, seconds, budget, &files, tick, out)
}

fn usage_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path, offset, keys @ ..] = rest else {
        return Err(Failure::refused("usage: usage ROOT PATH OFFSET [KEY]..."));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    let offset = args::number(offset, "offset")?;
    if keys.len() > 64 {
        return Err(Failure::refused("at most 64 keys"));
    }
    keys.iter().try_for_each(|key| args::usage_key(key))?;
    usage::run(&root, &path, offset, keys, out)
}

fn image_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path, start, end] = rest else {
        return Err(Failure::refused("usage: image ROOT PATH START END"));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    image::run(&root, &path, args::number(start, "start")?, args::number(end, "end")?, out)
}

fn subagents_command(rest: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let [root, path] = rest else {
        return Err(Failure::refused("usage: subagents ROOT PATH"));
    };
    let root = args::root(root)?;
    let path = args::transcript(&root, path)?;
    subagents::run(&root, &path, out)
}

/// Runs the command named by the first argument.
///
/// # Errors
/// A [`Failure`] whose exit code says what went wrong; nothing is printed for a refused argument.
pub fn dispatch(arguments: &[String], out: &mut impl Write) -> Result<(), Failure> {
    let Some((command, rest)) = arguments.split_first() else {
        return Err(Failure::refused("usage: follow|usage|bind|image|subagents ..."));
    };
    match command.as_str() {
        "follow" => follow_command(rest, out),
        "usage" => usage_command(rest, out),
        "bind" => match rest {
            [pid] => bind::run(pid, None, out),
            [pid, root] => bind::run(pid, Some(root), out),
            _ => Err(Failure::refused("usage: bind PID [ROOT]")),
        },
        "image" => image_command(rest, out),
        "subagents" => subagents_command(rest, out),
        other => Err(Failure::refused(format!("unknown command: {other}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &[&str]) -> Vec<String> {
        text.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn follow_looks_every_20_ms_when_no_tick_is_given_and_when_a_tick_of_20_is() {
        let none = words(&["root", "5"]);
        let twenty = words(&["--tick", "20", "root", "5"]);
        let hundred = words(&["--tick", "100", "root", "5"]);
        let ticks = [follow_tick(&none), follow_tick(&twenty), follow_tick(&hundred)].map(|answer| answer.map(|(tick, rest)| (tick, rest.len())).ok());
        assert_eq!(ticks, [Some((Duration::from_millis(20), 2)), Some((Duration::from_millis(20), 2)), Some((Duration::from_millis(100), 2))]);
    }
}

use reader_helper::dispatch;
use reader_helper::failure::Failure;
use std::io::{self, BufWriter, Write};
use std::process::ExitCode;

fn run() -> Result<(), Failure> {
    let arguments = std::env::args_os()
        .skip(1)
        .map(|argument| argument.into_string().map_err(|_| Failure::Refused("argument is not UTF-8".to_string())))
        .collect::<Result<Vec<String>, Failure>>()?;
    let mut out = BufWriter::new(io::stdout().lock());
    dispatch(&arguments, &mut out)?;
    out.flush()?;
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            eprintln!("reader-helper: {failure}");
            ExitCode::from(u8::try_from(failure.exit_code()).unwrap_or(1))
        }
    }
}

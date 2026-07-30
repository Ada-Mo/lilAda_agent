#include "MotorDriver.h"

namespace MotorDriver {

constexpr int MOTOR_LEFT_IN1 = 13;
constexpr int MOTOR_LEFT_IN2 = 12;

constexpr int MOTOR_RIGHT_IN1 = 14;
constexpr int MOTOR_RIGHT_IN2 = 27;

constexpr int LEFT_IN1_CHANNEL = 0;
constexpr int LEFT_IN2_CHANNEL = 1;
constexpr int RIGHT_IN1_CHANNEL = 2;
constexpr int RIGHT_IN2_CHANNEL = 3;

constexpr int PWM_FREQUENCY = 1000;
constexpr int PWM_RESOLUTION_BITS = 8;

constexpr bool LEFT_MOTOR_REVERSE = true;
constexpr bool RIGHT_MOTOR_REVERSE = false;

int currentSpeed = 150;

int clampSpeed(int speed) {
  if (speed < 0) {
    return 0;
  }
  if (speed > 255) {
    return 255;
  }
  return speed;
}

void writeMotor(
  int forwardChannel,
  int backwardChannel,
  bool logicalForward,
  bool reversePolarity
) {
  const bool electricalForward = logicalForward != reversePolarity;

  if (electricalForward) {
    ledcWrite(backwardChannel, 0);
    ledcWrite(forwardChannel, currentSpeed);
  } else {
    ledcWrite(forwardChannel, 0);
    ledcWrite(backwardChannel, currentSpeed);
  }
}

void begin() {
  pinMode(MOTOR_LEFT_IN1, OUTPUT);
  pinMode(MOTOR_LEFT_IN2, OUTPUT);
  pinMode(MOTOR_RIGHT_IN1, OUTPUT);
  pinMode(MOTOR_RIGHT_IN2, OUTPUT);

  ledcSetup(LEFT_IN1_CHANNEL, PWM_FREQUENCY, PWM_RESOLUTION_BITS);
  ledcSetup(LEFT_IN2_CHANNEL, PWM_FREQUENCY, PWM_RESOLUTION_BITS);
  ledcSetup(RIGHT_IN1_CHANNEL, PWM_FREQUENCY, PWM_RESOLUTION_BITS);
  ledcSetup(RIGHT_IN2_CHANNEL, PWM_FREQUENCY, PWM_RESOLUTION_BITS);

  ledcAttachPin(MOTOR_LEFT_IN1, LEFT_IN1_CHANNEL);
  ledcAttachPin(MOTOR_LEFT_IN2, LEFT_IN2_CHANNEL);
  ledcAttachPin(MOTOR_RIGHT_IN1, RIGHT_IN1_CHANNEL);
  ledcAttachPin(MOTOR_RIGHT_IN2, RIGHT_IN2_CHANNEL);

  stopAll();
}

void setSpeed(int speed) {
  currentSpeed = clampSpeed(speed);
}

int getSpeed() {
  return currentSpeed;
}

void leftForward() {
  writeMotor(LEFT_IN1_CHANNEL, LEFT_IN2_CHANNEL, true, LEFT_MOTOR_REVERSE);
}

void leftBackward() {
  writeMotor(LEFT_IN1_CHANNEL, LEFT_IN2_CHANNEL, false, LEFT_MOTOR_REVERSE);
}

void leftStop() {
  ledcWrite(LEFT_IN1_CHANNEL, 0);
  ledcWrite(LEFT_IN2_CHANNEL, 0);
}

void rightForward() {
  writeMotor(RIGHT_IN1_CHANNEL, RIGHT_IN2_CHANNEL, true, RIGHT_MOTOR_REVERSE);
}

void rightBackward() {
  writeMotor(RIGHT_IN1_CHANNEL, RIGHT_IN2_CHANNEL, false, RIGHT_MOTOR_REVERSE);
}

void rightStop() {
  ledcWrite(RIGHT_IN1_CHANNEL, 0);
  ledcWrite(RIGHT_IN2_CHANNEL, 0);
}

void stopAll() {
  leftStop();
  rightStop();
}

}
